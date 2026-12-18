const { app, globalShortcut, screen } = require('electron');
const shortcutsRepository = require('./repositories');
const internalBridge = require('../../bridge/internalBridge');
const askService = require('../ask/askService');

const LEGACY_QUIT_SHORTCUTS = ['Cmd+Alt+Q', 'Ctrl+Alt+Q'];


class ShortcutsService {
    constructor() {
        this.lastVisibleWindows = new Set(['header']);
        this.mouseEventsIgnored = false;
        this.windowPool = null;
        this.allWindowVisibility = true;
        // Previous/next answer: { accelerator: handler }, registered only while
        // the Ask window is on screen. A global shortcut takes the key from
        // every app, and Cmd+[ is outdent in code editors.
        this.answerShortcuts = {};
        this.answerShortcutsEnabled = false;
        this.answerShortcutsActive = new Set();
    }

    initialize(windowPool) {
        this.windowPool = windowPool;
        internalBridge.on('reregister-shortcuts', () => {
            console.log('[ShortcutsService] Reregistering shortcuts due to header state change.');
            this.registerShortcuts();
        });
        internalBridge.on('ask:visibilityChanged', () => this.syncAnswerShortcuts());
        console.log('[ShortcutsService] Initialized with dependencies and event listener.');
    }

    async openShortcutSettingsWindow () {
        const keybinds = await this.loadKeybinds();
        const shortcutWin = this.windowPool.get('shortcut-settings');
        shortcutWin.webContents.send('shortcut:loadShortcuts', keybinds);

        this._unregisterEverything();
        internalBridge.emit('window:requestVisibility', { name: 'shortcut-settings', visible: true });
        console.log('[ShortcutsService] Shortcut settings window opened.');
        return { success: true };
    }

    async closeShortcutSettingsWindow () {
        await this.registerShortcuts();
        internalBridge.emit('window:requestVisibility', { name: 'shortcut-settings', visible: false });
        console.log('[ShortcutsService] Shortcut settings window closed.');
        return { success: true };
    }

    async handleSaveShortcuts(newKeybinds) {
        try {
            await this.saveKeybinds(newKeybinds);
            await this.closeShortcutSettingsWindow();
            return { success: true };
        } catch (error) {
            console.error("Failed to save shortcuts:", error);
            await this.closeShortcutSettingsWindow();
            return { success: false, error: error.message };
        }
    }

    async handleRestoreDefaults() {
        const defaults = this.getDefaultKeybinds();
        return defaults;
    }

    getDefaultKeybinds() {
        const isMac = process.platform === 'darwin';
        return {
            moveUp: isMac ? 'Cmd+Up' : 'Ctrl+Up',
            moveDown: isMac ? 'Cmd+Down' : 'Ctrl+Down',
            moveLeft: isMac ? 'Cmd+Left' : 'Ctrl+Left',
            moveRight: isMac ? 'Cmd+Right' : 'Ctrl+Right',
            toggleVisibility: isMac ? 'Cmd+\\' : 'Ctrl+\\',
            toggleClickThrough: isMac ? 'Cmd+M' : 'Ctrl+M',
            nextStep: isMac ? 'Cmd+Enter' : 'Ctrl+Enter',
            manualScreenshot: isMac ? 'Cmd+Shift+S' : 'Ctrl+Shift+S',
            previousResponse: isMac ? 'Cmd+[' : 'Ctrl+[',
            nextResponse: isMac ? 'Cmd+]' : 'Ctrl+]',
            scrollUp: isMac ? 'Cmd+Shift+Up' : 'Ctrl+Shift+Up',
            scrollDown: isMac ? 'Cmd+Shift+Down' : 'Ctrl+Shift+Down',
            // Show/hide plus Option. Kept away from Q: Cmd+Shift+Q and
            // Cmd+Option+Shift+Q log out of macOS (the latter without asking),
            // and a global Cmd+Q would stop quitting every other app.
            quitApp: isMac ? 'Cmd+Alt+\\' : 'Ctrl+Alt+\\',
        };
    }

    async loadKeybinds() {
        let keybindsArray = await shortcutsRepository.getAllKeybinds();

        if (!keybindsArray || keybindsArray.length === 0) {
            console.log(`[Shortcuts] No keybinds found. Loading defaults.`);
            const defaults = this.getDefaultKeybinds();
            await this.saveKeybinds(defaults); 
            return defaults;
        }

        const keybinds = {};
        keybindsArray.forEach(k => {
            keybinds[k.action] = k.accelerator;
        });

        const defaults = this.getDefaultKeybinds();
        let needsUpdate = false;
        // The first quit shortcut was one Shift away from the instant macOS log
        // out (Cmd+Option+Shift+Q). Move it unless the user picked their own.
        if (LEGACY_QUIT_SHORTCUTS.includes(keybinds.quitApp)) {
            keybinds.quitApp = defaults.quitApp;
            needsUpdate = true;
        }
        for (const action in defaults) {
            if (!keybinds[action]) {
                keybinds[action] = defaults[action];
                needsUpdate = true;
            }
        }

        if (needsUpdate) {
            console.log('[Shortcuts] Updating missing keybinds with defaults.');
            await this.saveKeybinds(keybinds);
        }

        return keybinds;
    }

    async saveKeybinds(newKeybinds) {
        const keybindsToSave = [];
        for (const action in newKeybinds) {
            if (Object.prototype.hasOwnProperty.call(newKeybinds, action)) {
                keybindsToSave.push({
                    action: action,
                    accelerator: newKeybinds[action],
                });
            }
        }
        await shortcutsRepository.upsertKeybinds(keybindsToSave);
        console.log(`[Shortcuts] Saved keybinds.`);
    }

    async toggleAllWindowsVisibility() {
        // Re-sync with the real window state - visibility can also be changed
        // from outside this service (e.g. the tray menu).
        const header = this.windowPool?.get('header');
        if (header && !header.isDestroyed()) {
            this.allWindowVisibility = header.isVisible();
        }

        const targetVisibility = !this.allWindowVisibility;
        internalBridge.emit('window:requestToggleAllWindowsVisibility', {
            targetVisibility: targetVisibility
        });

        if (this.allWindowVisibility) {
            await this.registerShortcuts(true);
        } else {
            await this.registerShortcuts();
        }

        this.allWindowVisibility = !this.allWindowVisibility;
    }

    async registerShortcuts(registerOnlyToggleVisibility = false) {
        if (!this.windowPool) {
            console.error('[Shortcuts] Service not initialized. Cannot register shortcuts.');
            return;
        }
        const keybinds = await this.loadKeybinds();
        this._unregisterEverything();
        this.answerShortcuts = {};

        const header = this.windowPool.get('header');
        const mainWindow = header;

        const sendToRenderer = (channel, ...args) => {
            this.windowPool.forEach(win => {
                if (win && !win.isDestroyed()) {
                    try {
                        win.webContents.send(channel, ...args);
                    } catch (e) {
                        // Ignore errors for destroyed windows
                    }
                }
            });
        };
        
        sendToRenderer('shortcuts-updated', keybinds);

        // Quit works in every state, also while the windows are hidden.
        // app.quit() runs the graceful shutdown in index.js (stops Ollama too).
        const registerQuit = () => {
            if (!keybinds.quitApp) return;
            try {
                globalShortcut.register(keybinds.quitApp, () => app.quit());
            } catch (e) {
                console.error(`[Shortcuts] Failed to register quit shortcut (${keybinds.quitApp}):`, e.message);
            }
        };

        if (registerOnlyToggleVisibility) {
            if (keybinds.toggleVisibility) {
                globalShortcut.register(keybinds.toggleVisibility, () => this.toggleAllWindowsVisibility());
            }
            registerQuit();
            console.log('[Shortcuts] registerOnlyToggleVisibility, only toggleVisibility shortcut is registered.');
            return;
        }

        // --- Hardcoded shortcuts ---
        const isMac = process.platform === 'darwin';
        const modifier = isMac ? 'Cmd' : 'Ctrl';

        const displays = screen.getAllDisplays();
        if (displays.length > 1) {
            displays.forEach((display, index) => {
                const key = `${modifier}+Shift+${index + 1}`;
                globalShortcut.register(key, () => internalBridge.emit('window:moveToDisplay', { displayId: display.id }));
            });
        }

        const edgeDirections = [
            { key: `${modifier}+Shift+Left`, direction: 'left' },
            { key: `${modifier}+Shift+Right`, direction: 'right' },
        ];
        edgeDirections.forEach(({ key, direction }) => {
            globalShortcut.register(key, () => {
                if (header && header.isVisible()) internalBridge.emit('window:moveToEdge', { direction });
            });
        });

        // --- User-configurable shortcuts ---
        // Before setup (API key / permission headers) the feature windows don't exist yet.
        // Lazy: windowManager requires this module.
        if (require('../../window/windowManager').getCurrentHeaderState() !== 'main') {
            if (keybinds.toggleVisibility) {
                globalShortcut.register(keybinds.toggleVisibility, () => this.toggleAllWindowsVisibility());
            }
            registerQuit();
            return;
        }

        for (const action in keybinds) {
            const accelerator = keybinds[action];
            if (!accelerator) continue;

            let callback;
            switch(action) {
                case 'toggleVisibility':
                    callback = () => this.toggleAllWindowsVisibility();
                    break;
                case 'quitApp':
                    registerQuit();
                    break;
                case 'nextStep':
                    callback = () => askService.toggleAskButton(true);
                    break;
                // Registered while Ask is visible, by syncAnswerShortcuts.
                case 'previousResponse':
                    this.answerShortcuts[accelerator] = () => askService.showPreviousAnswer();
                    break;
                case 'nextResponse':
                    this.answerShortcuts[accelerator] = () => askService.showNextAnswer();
                    break;
                case 'scrollUp':
                    callback = () => {
                        const askWindow = this.windowPool.get('ask');
                        if (askWindow && !askWindow.isDestroyed() && askWindow.isVisible()) {
                            askWindow.webContents.send('aks:scrollResponseUp');
                        }
                    };
                    break;
                case 'scrollDown':
                    callback = () => {
                        const askWindow = this.windowPool.get('ask');
                        if (askWindow && !askWindow.isDestroyed() && askWindow.isVisible()) {
                            askWindow.webContents.send('aks:scrollResponseDown');
                        }
                    };
                    break;
                case 'moveUp':
                    callback = () => { if (header && header.isVisible()) internalBridge.emit('window:moveStep', { direction: 'up' }); };
                    break;
                case 'moveDown':
                    callback = () => { if (header && header.isVisible()) internalBridge.emit('window:moveStep', { direction: 'down' }); };
                    break;
                case 'moveLeft':
                    callback = () => { if (header && header.isVisible()) internalBridge.emit('window:moveStep', { direction: 'left' }); };
                    break;
                case 'moveRight':
                    callback = () => { if (header && header.isVisible()) internalBridge.emit('window:moveStep', { direction: 'right' }); };
                    break;
                case 'toggleClickThrough':
                     callback = () => {
                        this.mouseEventsIgnored = !this.mouseEventsIgnored;
                        if(mainWindow && !mainWindow.isDestroyed()){
                            mainWindow.setIgnoreMouseEvents(this.mouseEventsIgnored, { forward: true });
                            mainWindow.webContents.send('click-through-toggled', this.mouseEventsIgnored);
                        }
                     };
                     break;
                // manualScreenshot: nothing handles it, and a registered global
                // shortcut would block the key in every app.
            }
            
            if (callback) {
                try {
                    globalShortcut.register(accelerator, callback);
                } catch(e) {
                    console.error(`[Shortcuts] Failed to register shortcut for "${action}" (${accelerator}):`, e.message);
                }
            }
        }
        this.answerShortcutsEnabled = true;
        this.syncAnswerShortcuts();
        console.log('[Shortcuts] All shortcuts have been registered.');
    }

    /** Registers the previous/next answer shortcuts while Ask is visible, and frees the keys otherwise. */
    syncAnswerShortcuts() {
        const ask = this.windowPool?.get('ask');
        const wanted = this.answerShortcutsEnabled && !!ask && !ask.isDestroyed() && ask.isVisible();
        for (const [accelerator, handler] of Object.entries(this.answerShortcuts)) {
            const active = this.answerShortcutsActive.has(accelerator);
            if (wanted && !active) {
                try {
                    if (globalShortcut.register(accelerator, handler)) this.answerShortcutsActive.add(accelerator);
                } catch (e) {
                    console.error(`[Shortcuts] Failed to register answer shortcut (${accelerator}):`, e.message);
                }
            } else if (!wanted && active) {
                globalShortcut.unregister(accelerator);
                this.answerShortcutsActive.delete(accelerator);
            }
        }
    }

    _unregisterEverything() {
        globalShortcut.unregisterAll();
        this.answerShortcutsEnabled = false;
        this.answerShortcutsActive.clear();
    }

    unregisterAll() {
        this._unregisterEverything();
        console.log('[Shortcuts] All shortcuts have been unregistered.');
    }
}


const shortcutsService = new ShortcutsService();

module.exports = shortcutsService;
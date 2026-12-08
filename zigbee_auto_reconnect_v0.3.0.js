/**
 * Zigbee Auto-Reconnect
 * Author:  Speefak
 * Version: 0.3.0
 *
 * Startet eine oder mehrere Zigbee-Instanzen neu, wenn die Verbindung zum
 * Coordinator abbricht (info.connection === false). Mit Karenzzeit,
 * Retry-Limit und Schutz vor Dauerloop. Pro Instanz eigener Zähler und Timer.
 * Optional Benachrichtigung per Telegram oder E-Mail, wenn alle Reconnect-
 * Versuche fehlgeschlagen sind.
 *
 * ---------------------------------------------------------------------------
 * Freischaltung im JavaScript-Adapter (javascript.0)
 * ---------------------------------------------------------------------------
 * Admin -> Instanzen -> javascript.0 -> Haupteinstellungen:
 *   - RESTART_METHOD = 'setObject' -> "Kommando setObject erlauben" aktivieren
 *   - RESTART_METHOD = 'exec'      -> "Kommando exec erlauben" aktivieren
 * Nur die Option aktivieren, die zur gewählten Methode passt.
 * Nach dem Speichern startet javascript.0 neu.
 *
 * Sicherheitshinweis:
 *   - setObject: Script kann Objekte in der ioBroker-DB ändern, bleibt aber
 *                innerhalb von ioBroker. -> SICHERER, empfohlen.
 *   - exec:      Script kann beliebige Shell-Befehle als iobroker-User
 *                ausführen (Zugriff auf Betriebssystemebene). -> weitreichender.
 *
 * ---------------------------------------------------------------------------
 * Benachrichtigung
 * ---------------------------------------------------------------------------
 *   - NOTIFY_METHOD = 'telegram' -> Telegram-Adapter muss installiert und
 *                                   konfiguriert sein (z. B. telegram.0)
 *   - NOTIFY_METHOD = 'email'    -> E-Mail-Adapter muss installiert und
 *                                   konfiguriert sein (z. B. email.0)
 *   - NOTIFY_METHOD = 'none'     -> keine Benachrichtigung
 * Die Nachricht wird pro Ausfall einmal gesendet, sobald alle Versuche
 * (MAX_RETRIES) erfolglos waren. Nach erfolgreichem Reconnect wird der
 * Zustand zurückgesetzt.
 *
 * ---------------------------------------------------------------------------
 * Changelog
 * ---------------------------------------------------------------------------
 * 0.3.0 (2026-12-08)
 *   - Benachrichtigung per Telegram oder E-Mail nach fehlgeschlagenen
 *     Reconnect-Versuchen (NOTIFY_METHOD), einmal pro Ausfall
 * 0.2.0 (2026-12-08)
 *   - Mehrere Zigbee-Instanzen (ZIGBEE_INSTANCES), Zähler/Timer je Instanz
 *   - Neustart-Methode wählbar (RESTART_METHOD: 'setObject' | 'exec')
 *   - Konfigurierbarer exec-Befehl (EXEC_COMMAND)
 *   - Script-Header mit Freischaltungs- und Sicherheitshinweisen
 * 0.1.0 (2026-12-08)
 *   - Erste Version: Reconnect via extendObject, Karenzzeit, Retry-Limit,
 *     Reset bei Erfolg, Timer-Cleanup in onStop()
 */

// ===================== Konfiguration =====================
const ZIGBEE_INSTANCES  = ['zigbee.0'];                     // Instanzen, z. B. ['zigbee.0', 'zigbee.1']
const RESTART_METHOD    = 'setObject';                      // 'setObject' | 'exec'
const EXEC_COMMAND      = 'iobroker restart {instance}';    // nur bei 'exec'; {instance} wird ersetzt
const MAX_RETRIES       = 3;                                // Max. Neustart-Versuche je Instanz
const RESTART_DELAY_SEC = 30;                               // Wartezeit zwischen den Versuchen
const INITIAL_DELAY_SEC = 10;                               // Karenzzeit nach erstem Abbruch

// Benachrichtigung bei fehlgeschlagenem Reconnect
const NOTIFY_METHOD            = 'none';                    // 'none' | 'telegram' | 'email'
const NOTIFY_TELEGRAM_INSTANCE = 'telegram.0';              // Telegram-Adapter-Instanz
const NOTIFY_TELEGRAM_USER     = '';                        // Empfänger (Benutzername), leer = alle
const NOTIFY_EMAIL_INSTANCE    = 'email.0';                 // E-Mail-Adapter-Instanz
const NOTIFY_EMAIL_TO          = '';                        // Empfänger, leer = Standard des Adapters
const NOTIFY_EMAIL_SUBJECT     = 'ioBroker: Zigbee-Reconnect fehlgeschlagen';
// =========================================================

// Laufzeitdaten je Instanz: { retryCount, timer, notified }
const instState = {};

// Verbindungs-State einer Instanz
function connId(inst) { return inst + '.info.connection'; }

// Timer einer Instanz sicher beenden
function clearTimer(inst) {
    const s = instState[inst];
    if (s.timer) {
        clearTimeout(s.timer);
        s.timer = null;
    }
}

// Nächsten Versuch nach 'sec' Sekunden einplanen
function scheduleAttempt(inst, sec) {
    clearTimer(inst);
    instState[inst].timer = setTimeout(() => attemptRestart(inst), sec * 1000);
}

// Instanz je nach konfigurierter Methode neu starten
function restartInstance(inst, cb) {
    if (RESTART_METHOD === 'exec') {
        // Shell-Befehl (benötigt "Kommando exec erlauben")
        exec(EXEC_COMMAND.replace(/\{instance\}/g, inst), (err) => cb(err));
    } else {
        // Objektänderung veranlasst den js-controller zum Neustart
        // (benötigt "Kommando setObject erlauben")
        extendObject('system.adapter.' + inst, { common: { enabled: true } }, (err) => cb(err));
    }
}

// Benachrichtigung senden (Telegram oder E-Mail)
function notify(inst) {
    const text = 'Zigbee-Adapter ' + inst + ': Verbindung zum Coordinator nach ' + MAX_RETRIES +
                 ' Reconnect-Versuchen nicht wiederhergestellt. Adapter bleibt inaktiv.';
    try {
        if (NOTIFY_METHOD === 'telegram') {
            const payload = { text: text };
            if (NOTIFY_TELEGRAM_USER) payload.user = NOTIFY_TELEGRAM_USER;
            sendTo(NOTIFY_TELEGRAM_INSTANCE, 'send', payload);
        } else if (NOTIFY_METHOD === 'email') {
            const payload = { text: text, subject: NOTIFY_EMAIL_SUBJECT };
            if (NOTIFY_EMAIL_TO) payload.to = NOTIFY_EMAIL_TO;
            sendTo(NOTIFY_EMAIL_INSTANCE, 'send', payload);
        } else {
            return; // 'none'
        }
        log('Zigbee Reconnect [' + inst + ']: Benachrichtigung (' + NOTIFY_METHOD + ') gesendet.', 'info');
    } catch (e) {
        log('Zigbee Reconnect [' + inst + ']: Benachrichtigung (' + NOTIFY_METHOD + ') fehlgeschlagen: ' + e, 'error');
    }
}

// Neustart-Versuch: Zustand prüfen, dann Instanz neu starten
function attemptRestart(inst) {
    const s = instState[inst];
    s.timer = null;

    getState(connId(inst), (err, state) => {
        // Zwischenzeitlich wieder verbunden -> nichts tun (Reset erfolgt im Trigger)
        if (!err && state && state.val === true) return;

        getObject('system.adapter.' + inst, (err2, obj) => {
            if (err2 || !obj || !obj.common) {
                log('Zigbee Reconnect [' + inst + ']: Instanzobjekt nicht lesbar.', 'error');
                return;
            }

            // Manuell deaktivierter Adapter wird nicht neu gestartet
            if (obj.common.enabled !== true) {
                log('Zigbee Reconnect [' + inst + ']: Instanz ist deaktiviert, kein Neustart.', 'info');
                return;
            }

            // Retry-Limit erreicht -> Abbruch, keine weiteren Neustarts, einmal benachrichtigen
            if (s.retryCount >= MAX_RETRIES) {
                log('Maximale Reconnect-Versuche erreicht. Zigbee-Adapter ' + inst + ' bleibt inaktiv.', 'error');
                if (!s.notified) {
                    s.notified = true;
                    notify(inst);
                }
                return;
            }

            s.retryCount++;
            log('Zigbee Reconnect [' + inst + '] Versuch ' + s.retryCount + '/' + MAX_RETRIES + '...', 'warn');

            // Folgeprüfung einplanen, damit kein Trigger-Event nötig ist,
            // falls die Verbindung nach dem Neustart dauerhaft false bleibt
            scheduleAttempt(inst, RESTART_DELAY_SEC);

            restartInstance(inst, (e) => {
                if (e) log('Zigbee Reconnect [' + inst + ']: Neustart (' + RESTART_METHOD + ') fehlgeschlagen: ' + e, 'error');
            });
        });
    });
}

// Verbindungsstatus einer Instanz auswerten
function handleConnection(inst, val) {
    const s = instState[inst];
    if (val === true) {
        // Verbindung wiederhergestellt -> Timer löschen, Zähler und Benachrichtigungs-Flag zurücksetzen
        const wasActive = s.timer !== null || s.retryCount > 0;
        clearTimer(inst);
        s.retryCount = 0;
        s.notified = false;
        if (wasActive) log('Zigbee-Verbindung wiederhergestellt (' + inst + '). Zähler zurückgesetzt.', 'info');
    } else if (val === false) {
        // Verbindungsabbruch -> Karenzzeit starten, sofern noch kein Timer läuft
        if (s.timer === null) scheduleAttempt(inst, s.retryCount === 0 ? INITIAL_DELAY_SEC : RESTART_DELAY_SEC);
    }
}

// Konfiguration prüfen
if (RESTART_METHOD !== 'setObject' && RESTART_METHOD !== 'exec') {
    log('Zigbee Reconnect: Ungültige RESTART_METHOD "' + RESTART_METHOD + '" (erlaubt: setObject | exec).', 'error');
}
if (['none', 'telegram', 'email'].indexOf(NOTIFY_METHOD) === -1) {
    log('Zigbee Reconnect: Ungültige NOTIFY_METHOD "' + NOTIFY_METHOD + '" (erlaubt: none | telegram | email).', 'error');
}

// Pro Instanz: Trigger registrieren und Initialzustand prüfen
ZIGBEE_INSTANCES.forEach((inst) => {
    instState[inst] = { retryCount: 0, timer: null, notified: false };

    on({ id: connId(inst), change: 'ne' }, (obj) => {
        handleConnection(inst, obj.state.val);
    });

    getState(connId(inst), (err, state) => {
        if (!err && state && state.val === false) handleConnection(inst, false);
    });
});

// Beim Beenden des Skripts alle Timer aufräumen
onStop((callback) => {
    Object.keys(instState).forEach(clearTimer);
    callback();
}, 1000);

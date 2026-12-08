/**
 * Zigbee Auto-Reconnect
 * Author: Speefak
 *
 * Startet die Zigbee-Instanz neu, wenn die Verbindung zum Coordinator abbricht.
 * Mit Karenzzeit, Retry-Limit und Schutz vor Dauerloop.
 */

// ===================== Konfiguration =====================
const ZIGBEE_INSTANCE   = 'zigbee.0';                       // Adapter-Instanz
const CONNECTION_STATE  = 'zigbee.0.info.connection';       // Boolean: true = verbunden
const MAX_RETRIES       = 3;                                // Max. Neustart-Versuche
const RESTART_DELAY_SEC = 30;                               // Wartezeit zwischen den Versuchen
const INITIAL_DELAY_SEC = 10;                               // Karenzzeit nach erstem Abbruch
// =========================================================

const INSTANCE_OBJ = 'system.adapter.' + ZIGBEE_INSTANCE;

let retryCount = 0;     // Anzahl bisheriger Neustart-Versuche
let timer      = null;  // laufender Timer (Karenzzeit bzw. Wartezeit)

// Timer sicher beenden
function clearTimer() {
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
}

// Nächsten Versuch nach 'sec' Sekunden einplanen
function scheduleAttempt(sec) {
    clearTimer();
    timer = setTimeout(attemptRestart, sec * 1000);
}

// Neustart-Versuch: Zustand prüfen, dann Instanz neu starten
function attemptRestart() {
    timer = null;

    getState(CONNECTION_STATE, (err, state) => {
        // Zwischenzeitlich wieder verbunden -> nichts tun (Reset erfolgt im Trigger)
        if (!err && state && state.val === true) return;

        getObject(INSTANCE_OBJ, (err2, obj) => {
            if (err2 || !obj || !obj.common) {
                log('Zigbee Reconnect: Instanzobjekt ' + INSTANCE_OBJ + ' nicht lesbar.', 'error');
                return;
            }

            // Manuell deaktivierter Adapter wird nicht neu gestartet
            if (obj.common.enabled !== true) {
                log('Zigbee Reconnect: ' + ZIGBEE_INSTANCE + ' ist deaktiviert, kein Neustart.', 'info');
                return;
            }

            // Retry-Limit erreicht -> Abbruch, keine weiteren Neustarts
            if (retryCount >= MAX_RETRIES) {
                log('Maximale Reconnect-Versuche erreicht. Zigbee-Adapter bleibt inaktiv.', 'error');
                return;
            }

            retryCount++;
            log('Zigbee Reconnect Versuch ' + retryCount + '/' + MAX_RETRIES + '...', 'warn');

            // Folgeprüfung vor dem Neustart einplanen, damit kein Trigger-Event nötig ist,
            // falls die Verbindung nach dem Neustart dauerhaft false bleibt
            scheduleAttempt(RESTART_DELAY_SEC);

            // Objektänderung veranlasst den js-controller zum Neustart der Instanz
            extendObject(INSTANCE_OBJ, { common: { enabled: true } }, (e) => {
                if (e) log('Zigbee Reconnect: Neustart fehlgeschlagen: ' + e, 'error');
            });
        });
    });
}

// Verbindungsstatus auswerten
function handleConnection(val) {
    if (val === true) {
        // Verbindung wiederhergestellt -> Timer löschen, Zähler zurücksetzen
        const wasActive = timer !== null || retryCount > 0;
        clearTimer();
        retryCount = 0;
        if (wasActive) log('Zigbee-Verbindung wiederhergestellt. Zähler zurückgesetzt.', 'info');
    } else if (val === false) {
        // Verbindungsabbruch -> Karenzzeit starten, sofern noch kein Timer läuft
        if (timer === null) scheduleAttempt(retryCount === 0 ? INITIAL_DELAY_SEC : RESTART_DELAY_SEC);
    }
}

// Trigger auf Änderungen des Verbindungsstatus
on({ id: CONNECTION_STATE, change: 'ne' }, (obj) => {
    handleConnection(obj.state.val);
});

// Initialzustand beim Skriptstart prüfen
getState(CONNECTION_STATE, (err, state) => {
    if (!err && state && state.val === false) handleConnection(false);
});

// Beim Beenden des Skripts Timer aufräumen
onStop((callback) => {
    clearTimer();
    callback();
}, 1000);

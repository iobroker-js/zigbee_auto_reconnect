/**
 * Zigbee Auto-Reconnect
 * Author:  Speefak
 * Version: 0.5.0
 *
 * Startet eine oder mehrere Zigbee-Instanzen neu, wenn die Verbindung zum
 * Coordinator abbricht (info.connection === false). Mit Karenzzeit,
 * Retry-Limit und Schutz vor Dauerloop. Pro Instanz eigener Zähler und Timer.
 * Optional Erreichbarkeits-Check des Coordinators (TCP oder Ping), damit
 * während eines Netzausfalls keine Versuche verbraucht werden, sowie
 * Benachrichtigung per Telegram oder E-Mail, wenn alle Versuche fehlgeschlagen
 * sind.
 *
 * ---------------------------------------------------------------------------
 * Adapterinterner Reconnect (zigbee-Adapter)
 * ---------------------------------------------------------------------------
 * Bei Netzwerk-Coordinators versucht der Zigbee-Adapter nach einem
 * Verbindungsverlust selbst dauerhaft einen Reconnect (fester Delay, kaum
 * konfigurierbar, nicht abschaltbar). Dabei wird nur das Zigbee-Subsystem
 * neu gestartet, nicht die Instanz. Ausgelöst wird das ausschließlich, wenn
 * Zigbee-Herdsman den Verbindungsverlust zum Coordinator meldet (nicht bei
 * Verlust einzelner Geräte). Erst nach erfolgreichem Reconnect auf TCP-Ebene
 * wird das Subsystem neu gestartet.
 * Dieses Script greift erst ein, wenn info.connection auf false bleibt.
 * INITIAL_DELAY_SEC sollte daher so hoch sein (z. B. 60-120 s), dass der
 * Adapter bei kurzen Netzwerk-Wacklern selbst reconnecten kann und dieser
 * Vorgang nicht durch einen Instanz-Neustart unterbrochen wird.
 *
 * ---------------------------------------------------------------------------
 * Freischaltung im JavaScript-Adapter (javascript.0)
 * ---------------------------------------------------------------------------
 * Admin -> Instanzen -> javascript.0 -> Haupteinstellungen:
 *   - RESTART_METHOD = 'setObject' -> "Kommando setObject erlauben" aktivieren
 *   - RESTART_METHOD = 'exec'      -> "Kommando exec erlauben" aktivieren
 *   - REACHABILITY_CHECK = 'tcp'   -> Builtin-Modul "net" in der Liste der
 *                                     erlaubten Builtin-Module ergänzen
 *   - REACHABILITY_CHECK = 'ping'  -> "Kommando exec erlauben" aktivieren
 *                                     WICHTIG: exec muss aktiv sein. Sonst schlägt
 *                                     der Ping immer fehl, der Coordinator gilt als
 *                                     nicht erreichbar und es erfolgt kein Neustart.
 * Nur die Optionen aktivieren, die zur gewählten Konfiguration passen.
 * Nach dem Speichern startet javascript.0 neu.
 *
 * Sicherheitshinweis:
 *   - setObject: Script kann Objekte in der ioBroker-DB ändern, bleibt aber
 *                innerhalb von ioBroker. -> SICHERER, empfohlen.
 *   - exec:      Script kann beliebige Shell-Befehle als iobroker-User
 *                ausführen (Zugriff auf Betriebssystemebene). -> weitreichender.
 *   - tcp-Check: nutzt nur das Node-Modul "net", kein exec nötig. -> dem
 *                Ping-Check vorzuziehen.
 *
 * ---------------------------------------------------------------------------
 * Erreichbarkeits-Check
 * ---------------------------------------------------------------------------
 *   - REACHABILITY_CHECK = 'off'  -> kein Check, Verhalten wie bisher
 *   - REACHABILITY_CHECK = 'tcp'  -> TCP-Verbindung zu Host:Port des Coordinators
 *   - REACHABILITY_CHECK = 'ping' -> ICMP-Ping auf den Host
 * Ist der Coordinator nicht erreichbar, wird kein Neustart durchgeführt und
 * kein Versuch gezählt; der Check wird alle REACHABILITY_INTERVAL_SEC
 * wiederholt. Sobald er erreichbar ist, erfolgt der Neustart sofort.
 * Nach REACHABILITY_MAX_WAIT_SEC ohne Erreichbarkeit wird abgebrochen
 * (Fehler im Log + Benachrichtigung). 0 = unbegrenzt warten.
 * Host/Port: aus COORDINATOR_HOSTS, sonst automatisch aus der Adapter-Config
 * (native.port im Format tcp://host:port).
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
 * Zusätzliche Benachrichtigungen (je einzeln abschaltbar):
 *   - NOTIFY_ON_REACHABLE -> Coordinator ist nach einer Unerreichbarkeit wieder
 *                            erreichbar (nur mit aktivem Erreichbarkeits-Check)
 *   - NOTIFY_ON_RESTART   -> Adapter-Neustart wurde durchgeführt (je Versuch)
 *
 * ---------------------------------------------------------------------------
 * Changelog
 * ---------------------------------------------------------------------------
 * 0.5.0 (2026-12-08)
 *   - Benachrichtigung, wenn der Coordinator wieder erreichbar ist
 *     (NOTIFY_ON_REACHABLE) und wenn ein Adapter-Neustart erfolgte
 *     (NOTIFY_ON_RESTART)
 * 0.4.0 (2026-12-08)
 *   - Erreichbarkeits-Check des Coordinators (REACHABILITY_CHECK: off | tcp | ping),
 *     Versuche werden nur bei erreichbarem Coordinator verbraucht
 *   - Konfigurierbar: COORDINATOR_HOSTS, Intervall, Timeout, max. Wartezeit
 *   - Info zum adapterinternen Reconnect im Header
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
const MAX_RETRIES       = 5;                                // Max. Neustart-Versuche je Instanz
const RESTART_DELAY_SEC = 60;                               // Wartezeit zwischen den Versuchen
const INITIAL_DELAY_SEC = 60;                               // Karenzzeit nach erstem Abbruch

// Erreichbarkeits-Check des Coordinators
const REACHABILITY_CHECK         = 'tcp';                   // 'off' | 'tcp' | 'ping'
const COORDINATOR_HOSTS          = {                        // Host/Port je Instanz; leer = automatisch aus Adapter-Config
    // 'zigbee.0': { host: '192.168.1.50', port: 6638 },
};
const REACHABILITY_INTERVAL_SEC  = 60;                     // Wiederholung des Checks bei nicht erreichbarem Coordinator
const REACHABILITY_TIMEOUT_SEC   = 3;                       // Timeout je Check
const REACHABILITY_MAX_WAIT_SEC  = 0;                       // Max. Wartezeit auf Erreichbarkeit, 0 = unbegrenzt

// Benachrichtigung bei fehlgeschlagenem Reconnect
const NOTIFY_METHOD            = 'telegram';                // 'none' | 'telegram' | 'email'
const NOTIFY_TELEGRAM_INSTANCE = 'telegram.0';              // Telegram-Adapter-Instanz
const NOTIFY_TELEGRAM_USER     = '';                        // Empfänger (Benutzername), leer = alle
const NOTIFY_EMAIL_INSTANCE    = 'email.0';                 // E-Mail-Adapter-Instanz
const NOTIFY_EMAIL_TO          = '';                        // Empfänger, leer = Standard des Adapters
const NOTIFY_EMAIL_SUBJECT     = 'ioBroker: Zigbee-Reconnect fehlgeschlagen';
const NOTIFY_ON_REACHABLE      = true;                      // Nachricht, wenn Coordinator wieder erreichbar ist
const NOTIFY_ON_RESTART        = true;                      // Nachricht, wenn Adapter-Neustart durchgeführt wurde
// =========================================================


// Laufzeitdaten je Instanz
const instState = {};

// Node-Modul "net" nur bei TCP-Check laden
let net = null;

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
function notify(text) {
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
        log('Zigbee Reconnect: Benachrichtigung (' + NOTIFY_METHOD + ') gesendet.', 'info');
    } catch (e) {
        log('Zigbee Reconnect: Benachrichtigung (' + NOTIFY_METHOD + ') fehlgeschlagen: ' + e, 'error');
    }
}

// Abbruch: Fehler loggen und einmal pro Ausfall benachrichtigen
function giveUp(inst, logText, notifyText) {
    const s = instState[inst];
    log(logText, 'error');
    if (!s.notified) {
        s.notified = true;
        notify(notifyText);
    }
}

// Host/Port des Coordinators ermitteln (Konfig, sonst native.port der Instanz)
function resolveTarget(inst, obj) {
    const cfg = COORDINATOR_HOSTS[inst] || {};
    let host = cfg.host || '';
    let port = cfg.port || 0;

    if (!host && obj && obj.native && typeof obj.native.port === 'string') {
        const m = obj.native.port.match(/^tcp:\/\/([^:\/]+):(\d+)/);
        if (m) {
            host = m[1];
            port = parseInt(m[2], 10);
        }
    }

    if (!host || !/^[A-Za-z0-9.\-:]+$/.test(host)) return null;       // ungültiger Host (auch Schutz vor Injection bei ping)
    if (REACHABILITY_CHECK === 'tcp' && !port) return null;
    return { host: host, port: port };
}

// TCP-Check (Modul "net")
function tcpCheck(target, cb) {
    let done = false;
    const sock = new net.Socket();
    const finish = (ok) => {
        if (done) return;
        done = true;
        sock.destroy();
        cb(ok);
    };
    sock.setTimeout(REACHABILITY_TIMEOUT_SEC * 1000);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(target.port, target.host);
}

// Ping-Check (benötigt "Kommando exec erlauben")
function pingCheck(target, cb) {
    exec('ping -c 1 -W ' + REACHABILITY_TIMEOUT_SEC + ' ' + target.host, (err) => cb(!err));
}

// Erreichbarkeit prüfen; cb(true) auch dann, wenn der Check deaktiviert oder nicht durchführbar ist
function checkReachability(inst, obj, cb) {
    if (REACHABILITY_CHECK === 'off') return cb(true);

    const s = instState[inst];
    const target = resolveTarget(inst, obj);
    if (!target) {
        if (!s.targetWarned) {
            s.targetWarned = true;
            log('Zigbee Reconnect [' + inst + ']: Host/Port des Coordinators nicht ermittelbar (COORDINATOR_HOSTS setzen), Erreichbarkeits-Check übersprungen.', 'warn');
        }
        return cb(true);
    }
    s.target = target;

    if (REACHABILITY_CHECK === 'tcp') {
        if (!net) return cb(true);
        tcpCheck(target, cb);
    } else {
        pingCheck(target, cb);
    }
}

// Neustart durchführen und Folgeprüfung einplanen
function doRestart(inst) {
    const s = instState[inst];
    s.retryCount++;
    log('Zigbee Reconnect [' + inst + '] Versuch ' + s.retryCount + '/' + MAX_RETRIES + '...', 'warn');

    // Folgeprüfung einplanen, damit kein Trigger-Event nötig ist,
    // falls die Verbindung nach dem Neustart dauerhaft false bleibt
    scheduleAttempt(inst, RESTART_DELAY_SEC);

    const attempt = s.retryCount;
    restartInstance(inst, (e) => {
        if (e) {
            log('Zigbee Reconnect [' + inst + ']: Neustart (' + RESTART_METHOD + ') fehlgeschlagen: ' + e, 'error');
        } else if (NOTIFY_ON_RESTART) {
            notify('Zigbee-Adapter ' + inst + ': Neustart durchgeführt (Versuch ' + attempt + '/' + MAX_RETRIES + ').');
        }
    });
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
                giveUp(inst,
                    'Maximale Reconnect-Versuche erreicht. Zigbee-Adapter ' + inst + ' bleibt inaktiv.',
                    'Zigbee-Adapter ' + inst + ': Verbindung zum Coordinator nach ' + MAX_RETRIES +
                    ' Reconnect-Versuchen nicht wiederhergestellt. Adapter bleibt inaktiv.');
                return;
            }

            // Erreichbarkeit des Coordinators prüfen (verbraucht keinen Versuch)
            checkReachability(inst, obj, (ok) => {
                if (!ok) {
                    if (s.unreachableSince === null) s.unreachableSince = Date.now();
                    const waited = Math.round((Date.now() - s.unreachableSince) / 1000);
                    const where = s.target ? s.target.host : inst;

                    if (REACHABILITY_MAX_WAIT_SEC > 0 && waited >= REACHABILITY_MAX_WAIT_SEC) {
                        giveUp(inst,
                            'Zigbee Reconnect [' + inst + ']: Coordinator ' + where + ' seit ' + waited + ' s nicht erreichbar. Zigbee-Adapter bleibt inaktiv.',
                            'Zigbee-Adapter ' + inst + ': Coordinator ' + where + ' seit ' + waited +
                            ' s nicht erreichbar. Kein Neustart durchgeführt, Adapter bleibt inaktiv.');
                        return;
                    }

                    if (!s.waitLogged) {
                        s.waitLogged = true;
                        log('Zigbee Reconnect [' + inst + ']: Coordinator ' + where + ' nicht erreichbar, warte auf Netzwerk (kein Versuch verbraucht).', 'warn');
                    }
                    scheduleAttempt(inst, REACHABILITY_INTERVAL_SEC);
                    return;
                }

                // Erreichbar -> Wartezustand zurücksetzen und neu starten
                if (s.waitLogged) {
                    log('Zigbee Reconnect [' + inst + ']: Coordinator wieder erreichbar.', 'info');
                    if (NOTIFY_ON_REACHABLE) {
                        const where2 = s.target ? s.target.host : inst;
                        notify('Zigbee-Adapter ' + inst + ': Coordinator ' + where2 + ' ist wieder erreichbar. Adapter-Neustart folgt.');
                    }
                }
                s.unreachableSince = null;
                s.waitLogged = false;
                doRestart(inst);
            });
        });
    });
}

// Verbindungsstatus einer Instanz auswerten
function handleConnection(inst, val) {
    const s = instState[inst];
    if (val === true) {
        // Verbindung wiederhergestellt -> Timer löschen, Zähler und Flags zurücksetzen
        const wasActive = s.timer !== null || s.retryCount > 0 || s.unreachableSince !== null;
        clearTimer(inst);
        s.retryCount = 0;
        s.notified = false;
        s.unreachableSince = null;
        s.waitLogged = false;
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
if (['off', 'tcp', 'ping'].indexOf(REACHABILITY_CHECK) === -1) {
    log('Zigbee Reconnect: Ungültige REACHABILITY_CHECK "' + REACHABILITY_CHECK + '" (erlaubt: off | tcp | ping).', 'error');
}
if (REACHABILITY_CHECK === 'tcp') {
    try {
        net = require('net');
    } catch (e) {
        log('Zigbee Reconnect: Modul "net" nicht verfügbar (in javascript.0 als Builtin-Modul erlauben), Erreichbarkeits-Check deaktiviert: ' + e, 'error');
    }
}

// Pro Instanz: Trigger registrieren und Initialzustand prüfen
ZIGBEE_INSTANCES.forEach((inst) => {
    instState[inst] = {
        retryCount: 0,
        timer: null,
        notified: false,
        unreachableSince: null,
        waitLogged: false,
        targetWarned: false,
        target: null
    };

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

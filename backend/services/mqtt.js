import { randomUUID } from 'node:crypto';
import { handleMqttTelemetry, handleMqttTimeout } from './telemetry.js';
import mqtt from 'mqtt';

let client = null;
let lastTelemetryAt = 0;
let watchdog = null;
let timeoutReported = false;

const TOPIC = 'structure-x/rover/telemetry';
const COMMAND_TOPIC = 'structure-x/rover/command';
const STATUS_TOPIC = 'structure-x/rover/status';
const TELEMETRY_TIMEOUT_MS = 15000;
const COMMAND_TIMEOUT_MS = 450;

const pendingCommands = new Map();

function failPendingCommands(reason) {
  for (const [id, pending] of pendingCommands) {
    clearTimeout(pending.timer);
    pending.reject(new Error(reason));
    pendingCommands.delete(id);
  }
}

export function publishMqttCommand(dir, timeoutMs = COMMAND_TIMEOUT_MS) {
  if (!['F', 'B', 'L', 'R', 'S'].includes(dir)) {
    return Promise.reject(new Error('Invalid MQTT movement direction'));
  }

  if (!client?.connected) {
    return Promise.reject(new Error('MQTT broker is disconnected'));
  }

  const id = randomUUID();
  const payload = JSON.stringify({ id, dir });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingCommands.delete(id);
      reject(new Error(`ESP32 MQTT acknowledgement timeout (${dir})`));
    }, timeoutMs);

    pendingCommands.set(id, { resolve, reject, timer });

    client.publish(COMMAND_TOPIC, payload, { qos: 1, retain: false }, (err) => {
      if (!err) return;

      const pending = pendingCommands.get(id);
      if (!pending) return;

      clearTimeout(pending.timer);
      pendingCommands.delete(id);
      pending.reject(new Error(`MQTT command publish failed: ${err.message}`));
    });
  });
}

export function startMqtt() {
  if (client) return client;

  const {
    MQTT_HOST,
    MQTT_PORT,
    MQTT_USERNAME,
    MQTT_PASSWORD,
    MQTT_CLIENT_ID,
  } = process.env;

  if (!MQTT_HOST || !MQTT_USERNAME || !MQTT_PASSWORD) {
    throw new Error('Missing MQTT environment variables');
  }

  client = mqtt.connect(`mqtts://${MQTT_HOST}:${MQTT_PORT || 8883}`, {
    username: MQTT_USERNAME,
    password: MQTT_PASSWORD,
    clientId: MQTT_CLIENT_ID || 'StructureX-Backend',
    rejectUnauthorized: true,
    clean: true,
    reconnectPeriod: 3000,
    connectTimeout: 30000,
    keepalive: 30,
    resubscribe: true,
  });

  client.on('connect', () => {
    console.log('[MQTT] Broker connected');

    client.subscribe(
      [TOPIC, STATUS_TOPIC].map((topic) => ({ topic, qos: 1 })),
      (err) => {
        if (err) {
          console.error('[MQTT] Subscribe failed:', err.message);
        } else {
          console.log('[MQTT] Telemetry and command-status subscriptions active');
        }
      },
    );
  });

  client.on('reconnect', () => {
    console.log('[MQTT] Reconnecting to broker...');
  });

  client.on('offline', () => {
    console.warn('[MQTT] Client offline');
    failPendingCommands('MQTT connection lost');
  });

  client.on('message', (topic, payload, packet) => {
    if (packet?.retain || payload.length > 4096) return;

    try {
      const data = JSON.parse(payload.toString());

      if (topic === TOPIC) {
        handleMqttTelemetry(data);
        lastTelemetryAt = Date.now();
        timeoutReported = false;
        console.log('[MQTT] Telemetry processed');
        return;
      }

      if (topic === STATUS_TOPIC && typeof data.id === 'string') {
        const pending = pendingCommands.get(data.id);
        if (!pending) return;

        clearTimeout(pending.timer);
        pendingCommands.delete(data.id);

        if (data.ok === true) {
          pending.resolve({
            ok: true,
            confirmed: true,
            dir: data.dir,
            id: data.id,
          });
        } else {
          pending.reject(new Error(data.error || 'ESP32 rejected MQTT command'));
        }
      }
    } catch (err) {
      console.error('[MQTT] Message processing failed:', err.message);
    }
  });

  client.on('error', (err) => {
    console.error('[MQTT] Error:', err.message);
  });

  client.on('close', () => {
    console.warn('[MQTT] Connection closed');
    failPendingCommands('MQTT connection closed');
  });

  lastTelemetryAt = Date.now();

  watchdog = setInterval(() => {
    if (
      lastTelemetryAt > 0 &&
      Date.now() - lastTelemetryAt > TELEMETRY_TIMEOUT_MS &&
      !timeoutReported
    ) {
      timeoutReported = true;
      console.warn('[MQTT] Telemetry timeout; waiting for fresh data');
      handleMqttTimeout();
    }
  }, 3000);

  watchdog.unref?.();
  return client;
}

export function stopMqtt() {
  if (watchdog) clearInterval(watchdog);
  watchdog = null;

  lastTelemetryAt = 0;
  timeoutReported = false;

  failPendingCommands('MQTT service stopped');

  if (!client) return;

  client.end(true);
  client = null;
}

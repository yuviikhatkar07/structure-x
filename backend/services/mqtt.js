import { handleMqttTelemetry, handleMqttTimeout } from './telemetry.js';
import mqtt from 'mqtt';

let client = null;
let lastTelemetryAt = 0;
let watchdog = null;
let timeoutReported = false;

const TOPIC = 'structure-x/rover/telemetry';
const TELEMETRY_TIMEOUT_MS = 15000;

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

    client.subscribe(TOPIC, { qos: 1 }, (err) => {
      if (err) console.error('[MQTT] Subscribe failed:', err.message);
      else console.log('[MQTT] Telemetry subscription active');
    });
  });

  client.on('reconnect', () => {
    console.log('[MQTT] Reconnecting to broker...');
  });

  client.on('offline', () => {
    console.warn('[MQTT] Client offline');
  });

  client.on('message', (topic, payload, packet) => {
    if (topic !== TOPIC || packet?.retain) return;

    try {
      if (payload.length > 4096) {
        console.error('[MQTT] Telemetry payload too large');
        return;
      }

      const data = JSON.parse(payload.toString());
      handleMqttTelemetry(data);

      lastTelemetryAt = Date.now();
      timeoutReported = false;

      console.log('[MQTT] Telemetry processed');
    } catch (err) {
      console.error('[MQTT] Telemetry processing failed:', err.message);
    }
  });

  client.on('error', (err) => {
    console.error('[MQTT] Error:', err.message);
  });

  client.on('close', () => {
    console.warn('[MQTT] Connection closed');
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

  if (!client) return;

  client.end(true);
  client = null;
}

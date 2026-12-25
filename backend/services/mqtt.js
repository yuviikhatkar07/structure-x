import { handleMqttTelemetry, handleMqttTimeout } from './telemetry.js';
import mqtt from 'mqtt';

let client = null;
let lastTelemetryAt = 0;
let watchdog = null;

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
    connectTimeout: 10000,
  });

  lastTelemetryAt = Date.now();
  watchdog = setInterval(() => {
    if (Date.now() - lastTelemetryAt > 5000) {
      handleMqttTimeout();
      lastTelemetryAt = Date.now();
    }
  }, 2000);
  watchdog.unref?.();

  client.on('connect', () => {
    console.log('[MQTT] Broker connected');
    client.subscribe(
      'structure-x/rover/telemetry',
      { qos: 1 },
      (err) => {
        if (err) console.error('[MQTT] Subscribe failed:', err.message);
        else console.log('[MQTT] Telemetry subscription active');
      },
    );
  });

  client.on('message', (topic, payload, packet) => {
    if (topic !== 'structure-x/rover/telemetry') return;
    if (packet?.retain) return;

    try {
      if (payload.length > 4096) {
        console.error('[MQTT] Telemetry payload too large');
        return;
      }
      const data = JSON.parse(payload.toString());
      handleMqttTelemetry(data);
      lastTelemetryAt = Date.now();
      console.log('[MQTT] Telemetry processed');
    } catch {
      console.error('[MQTT] Invalid telemetry JSON');
    }
  });

  client.on('error', (err) => {
    console.error('[MQTT] Error:', err.message);
  });

  client.on('close', () => {
    console.warn('[MQTT] Connection closed');
  });

  return client;
}

export function stopMqtt() {
  if (watchdog) clearInterval(watchdog);
  watchdog = null;
  lastTelemetryAt = 0;

  if (!client) return;
  client.end(true);
  client = null;
}

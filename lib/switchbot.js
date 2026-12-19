'use strict';

const crypto = require('node:crypto');

const API_URL = 'https://api.switch-bot.com/v1.1';
const SINGLE_CHANNEL_TYPES = new Set([
    'Plug Mini (EU)',
    'Plug Mini (IT)',
    'Outdoor Plug (EU)',
    'Relay Switch 1PM',
]);

function channelsForType(type) {
    if (SINGLE_CHANNEL_TYPES.has(type)) {
        return [{ id: '', power: 'power', energy: 'usedElectricity' }];
    }
    if (type === 'Relay Switch 2PM') {
        return [1, 2].map(number => ({
            id: `switch${number}`,
            power: `switch${number}Power`,
            energy: `switch${number}UsedElectricity`,
        }));
    }
    return [];
}

class SwitchBotClient {
    constructor(token, secret, fetchImpl = fetch) {
        this.token = token;
        this.secret = secret;
        this.fetch = fetchImpl;
    }

    async get(path) {
        const timestamp = Date.now().toString();
        const nonce = crypto.randomUUID();
        const signature = crypto.createHmac('sha256', this.secret)
            .update(this.token + timestamp + nonce)
            .digest('base64');
        const response = await this.fetch(`${API_URL}${path}`, {
            headers: {
                Authorization: this.token,
                sign: signature,
                t: timestamp,
                nonce,
            },
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) {
            throw new Error(`SwitchBot HTTP ${response.status}`);
        }
        const result = await response.json();
        if (result.statusCode !== 100) {
            throw new Error(`SwitchBot API status ${Number(result.statusCode) || 'unknown'}`);
        }
        return result.body;
    }

    async devices() {
        const body = await this.get('/devices');
        if (!body || !Array.isArray(body.deviceList)) {
            throw new Error('Invalid SwitchBot device list');
        }
        return body.deviceList;
    }

    async status(deviceId) {
        const body = await this.get(`/devices/${encodeURIComponent(deviceId)}/status`);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            throw new Error('Invalid SwitchBot device status');
        }
        return body;
    }
}

module.exports = { SwitchBotClient, channelsForType };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const Module = require('node:module');

class MockAdapter extends EventEmitter {
    constructor() {
        super();
        this.objects = {};
        this.states = {};
        this.log = { warn() {}, error() {} };
    }

    async setObjectNotExistsAsync(id, object) { this.objects[id] = object; }
    async setStateAsync(id, value, ack) { this.states[id] = { value, ack }; }
    setTimeout(callback, delay) { this.scheduled = { callback, delay }; return this.scheduled; }
    clearTimeout(timer) { this.cleared = timer; }
}

const originalLoad = Module._load;
Module._load = function (request, ...args) {
    return request === '@iobroker/adapter-core' ? { Adapter: MockAdapter } : originalLoad.call(this, request, ...args);
};
const createAdapter = require('../main');
Module._load = originalLoad;

test('polls supported devices and writes W and kWh for each channel', async () => {
    const adapter = createAdapter();
    adapter.interval = 300000;
    adapter.client = {
        devices: async () => [
            { deviceId: 'ABC', deviceName: 'Plug', deviceType: 'Plug Mini (EU)' },
            { deviceId: 'DEF', deviceName: 'Relay', deviceType: 'Relay Switch 2PM' },
            { deviceId: 'GHI', deviceType: 'Plug Mini (US)' },
        ],
        status: async id => id === 'ABC'
            ? { power: 125, usedElectricity: 30000 }
            : { switch1Power: 5, switch1UsedElectricity: 60000, switch2Power: 0, switch2UsedElectricity: 0 },
    };
    await adapter.poll();
    assert.deepEqual(adapter.states['devices.ABC.power'], { value: 125, ack: true });
    assert.deepEqual(adapter.states['devices.ABC.energyToday'], { value: 0.5, ack: true });
    assert.deepEqual(adapter.states['devices.DEF.switch1.energyToday'], { value: 1, ack: true });
    assert.deepEqual(adapter.states['devices.DEF.switch2.power'], { value: 0, ack: true });
    assert.equal(adapter.objects['devices.ABC.energyToday'].common.unit, 'kWh');
    assert.equal(adapter.objects['devices.GHI'], undefined);
    assert.equal(adapter.states['info.connection'].value, true);
    assert.equal(adapter.scheduled.delay, 300000);
    adapter.onUnload(() => {});
    assert.equal(adapter.cleared, adapter.scheduled);
});

test('keeps old values on missing measurements and continues other devices', async () => {
    const adapter = createAdapter();
    adapter.interval = 300000;
    adapter.states['devices.ABC.energyToday'] = { value: 4, ack: true };
    adapter.client = {
        devices: async () => [
            { deviceId: 'ABC', deviceType: 'Plug Mini (EU)' },
            { deviceId: 'DEF', deviceType: 'Plug Mini (EU)' },
        ],
        status: async id => id === 'ABC' ? { power: 10, usedElectricity: null } : { power: 2, usedElectricity: 1200 },
    };
    await adapter.poll();
    assert.equal(adapter.states['devices.ABC.energyToday'].value, 4);
    assert.equal(adapter.states['devices.DEF.energyToday'].value, 0.02);
    assert.equal(adapter.states['info.connection'].value, false);
});

test('reports API failures and retries on the next interval', async () => {
    const adapter = createAdapter();
    adapter.interval = 60000;
    adapter.client = { devices: async () => { throw new Error('unavailable'); } };
    await adapter.poll();
    assert.equal(adapter.states['info.connection'].value, false);
    assert.equal(adapter.scheduled.delay, 60000);
});

test('does not publish measurements reported for an offline device', async () => {
    const adapter = createAdapter();
    adapter.interval = 60000;
    adapter.client = {
        devices: async () => [{ deviceId: 'ABC', deviceType: 'Outdoor Plug (EU)' }],
        status: async () => ({ onlineStatus: 'offline', power: 12, usedElectricity: 60000 }),
    };
    await adapter.poll();
    assert.equal(adapter.states['devices.ABC.power'], undefined);
    assert.equal(adapter.states['info.connection'].value, false);
});

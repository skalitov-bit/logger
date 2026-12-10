'use strict';
const fs = require('fs');
const path = require('path');

// Standard OBD values exposed by some DMEs as F4xx identifiers over UDS.
// Support and scaling MUST be checked on the actual DME. No BMW/MHD private
// addresses, guessed lambda channels, or inferred target values are used.
const CHANNELS = [
    {name: 'dme_rpm', did: 0xF40C, bytes: 2, factor: 0.25, offset: 0, unit: 'rpm'},
    {name: 'dme_coolant', did: 0xF405, bytes: 1, factor: 1, offset: -40, unit: 'C'},
    {name: 'dme_intake_air', did: 0xF40F, bytes: 1, factor: 1, offset: -40, unit: 'C'},
    {name: 'dme_manifold_absolute', did: 0xF40B, bytes: 1, factor: 1, offset: 0, unit: 'kPa'},
    {name: 'dme_barometric', did: 0xF433, bytes: 1, factor: 1, offset: 0, unit: 'kPa'},
    {name: 'dme_timing_cylinder1', did: 0xF40E, bytes: 1, factor: 0.5, offset: -64, unit: 'deg_BTDC'},
    {name: 'dme_rail_gauge', did: 0xF423, bytes: 2, factor: 0.1, offset: 0, unit: 'bar'},
    {name: 'dme_throttle_absolute', did: 0xF411, bytes: 1, factor: 100 / 255, offset: 0, unit: 'percent'}
];
const hex = b => Array.from(b || []).map(x => ('0' + x.toString(16)).slice(-2)).join('').toUpperCase();
const csv = x => '"' + String(x === null || x === undefined ? '' : x).replace(/"/g, '""') + '"';
function decode(ch, reply) {
    if (!reply || !reply.length) return {value: null, status: 'timeout'};
    if (reply[0] === 0x7F && reply[1] === 0x22) return {value: null, status: 'nrc_' + hex([reply[2]])};
    if (reply[0] !== 0x62 || reply[1] !== (ch.did >> 8) || reply[2] !== (ch.did & 255)) return {value: null, status: 'unmatched'};
    if (reply.length !== 3 + ch.bytes) return {value: null, status: 'unexpected_length'};
    let raw = 0;
    for (let i = 3; i < reply.length; i++) raw = raw * 256 + reply[i];
    return {value: raw * ch.factor + ch.offset, status: 'provisional'};
}
class Recorder {
    constructor(dir, options) {
        this.dir = dir; this.options = options || {}; this.fd = null; this.rows = 0;
        this.sessionLimit = this.options.sessionLimit || 50 * 1024 * 1024;
        this.totalLimit = this.options.totalLimit || 180 * 1024 * 1024;
        this.buffer = ''; this.bytes = 0; this.counts = {}; this.stats = {};
    }
    start(metadata) {
        if (this.fd !== null) return;
        if (!fs.existsSync(this.dir)) fs.mkdirSync(this.dir);
        this.total = fs.readdirSync(this.dir).reduce((n, file) => {
            const s = fs.statSync(path.join(this.dir, file)); return n + (s.isFile() ? s.size : 0);
        }, 0);
        if (this.total >= this.totalLimit) throw new Error('Log storage limit reached; copy/remove old logs first');
        const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid;
        this.file = path.join(this.dir, id + '.csv');
        fs.writeFileSync(path.join(this.dir, id + '.json'), JSON.stringify({schema: 1, metadata,
            channels: CHANNELS, time: 'UTC receipt time + monotonic elapsed milliseconds',
            note: 'Event rows are asynchronous. Receipt rate is not ECU sampling rate. No interpolation.',
            complete: false}, null, 2), {flag: 'wx'});
        this.metadataFile = path.join(this.dir, id + '.json');
        this.fd = fs.openSync(this.file, 'wx', 0o600);
        this.rows = 0; this.bytes = 0; this.counts = {}; this.stats = {}; this.buffer = '';
        this.t0 = process.hrtime(); this.elapsed = 0;
        this.buffer = 'utc,elapsed_ms,channel,value,unit,status,source,request_ms,raw\n';
        this.flush();
        this.timer = setInterval(() => { try { this.flush(); } catch (e) { this.fail(e); } }, 1000);
    }
    add(name, value, unit, status, source, raw, requestMs) {
        if (this.fd === null) return;
        const elapsed = process.hrtime(this.t0);
        this.elapsed = elapsed[0] * 1000 + elapsed[1] / 1e6;
        const row = [new Date().toISOString(), this.elapsed.toFixed(3), name, value, unit, status, source,
            requestMs === undefined ? '' : requestMs, raw].map(csv).join(',') + '\n';
        const pending = Buffer.byteLength(this.buffer) + Buffer.byteLength(row);
        if (this.bytes + pending > this.sessionLimit || this.total + pending > this.totalLimit) {
            this.fail(new Error('Log size limit reached; recording stopped')); return;
        }
        this.buffer += row; this.rows++;
        this.counts[status] = (this.counts[status] || 0) + 1;
        const st = this.stats[name] || (this.stats[name] = {rows: 0, valid: 0, firstMs: this.elapsed, lastMs: this.elapsed});
        st.rows++; st.lastMs = this.elapsed;
        if (value !== null && value !== undefined) st.valid++;
        if (Buffer.byteLength(this.buffer) >= 32768) { try { this.flush(); } catch (e) { this.fail(e); } }
    }
    flush() {
        if (this.fd === null || !this.buffer) return;
        const b = Buffer.from(this.buffer, 'utf8'); let offset = 0;
        try {
            while (offset < b.length) {
                const n = fs.writeSync(this.fd, b, offset, b.length - offset);
                if (!n) throw new Error('CSV write made no progress');
                offset += n; this.bytes += n; this.total += n;
            }
        } finally {
            this.buffer = b.slice(offset).toString('utf8');
        }
    }
    stop(reason) {
        if (this.fd === null) return;
        clearInterval(this.timer);
        let error = null;
        try { this.flush(); fs.fsyncSync(this.fd); } catch (e) { error = e; }
        try { fs.closeSync(this.fd); } catch (e) { error = error || e; }
        this.fd = null; this.buffer = '';
        try {
            const meta = JSON.parse(fs.readFileSync(this.metadataFile, 'utf8'));
            Object.assign(meta, {complete: !error, stopReason: String(error || reason || 'manual'), rows: this.rows,
                durationMs: this.elapsed, statuses: this.counts, channelStats: this.stats});
            fs.writeFileSync(this.metadataFile, JSON.stringify(meta, null, 2));
        } catch (e) { error = error || e; }
        if (error && this.options.onError) this.options.onError(error);
    }
    fail(e) { this.stop(e.message); if (this.options.onError) this.options.onError(e); }
}
module.exports = {CHANNELS, decode, Recorder, hex, csv};

'use strict';
const {CHANNELS} = require('./core');
const IFACE = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
// Read-only transport, single outstanding request, fixed physical DME address.
class ReadDme {
    constructor(signals, log, timeoutMs) {
        this.signals = signals; this.log = log; this.timeoutMs = timeoutMs || 2500;
        this.pending = null; this.available = false; this.closed = false;
    }
    async init() {
        this.p = await this.signals.proxy(IFACE, 'SystemFunctionsInternalTasuInst1');
        await this.signals.on(this.p, 'sendTasuResponse', v => this.receive(v), this.log);
        await this.signals.onAvailable(this.p, a => {
            this.available = a;
            if (!a && this.pending) this.pending.finish({error: 'provider_unavailable'});
        });
    }
    receive(v) {
        const p = this.pending; if (!p) return;
        if (v && v.errorCode !== undefined && v.errorCode !== 0 && v.errorCode !== 'NO_ERROR') {
            p.finish({error: 'transport_' + String(v.errorCode)}); return;
        }
        const raw = v && v.udsResponse !== undefined ? v.udsResponse : v;
        const b = Buffer.from(raw && raw.data ? raw.data : raw || []);
        if (b.length >= 5 && b[2] === 0x7F) { p.finish({error: 'transport_rejected_' + b[4]}); return; }
        if (b.length < 10 || b[6] !== 0x12) return;
        const u = Array.from(b.slice(9));
        if (u[0] === 0x7F && u[1] === 0x22) {
            if (u[2] === 0x78) return; // bounded by original hard timeout
            p.finish({reply: u}); return;
        }
        if (u[0] === 0x62 && u[1] === (p.did >> 8) && u[2] === (p.did & 255)) p.finish({reply: u});
    }
    read(did) {
        if (!CHANNELS.some(c => c.did === did)) return Promise.reject(new Error('DID not allowed'));
        if (this.pending) return Promise.reject(new Error('Concurrent DME request refused'));
        if (this.closed || !this.available) return Promise.resolve({error: 'provider_unavailable'});
        return new Promise(resolve => {
            let done = false; let timer;
            const finish = result => {
                if (done) return; done = true; clearTimeout(timer);
                this.pending = null; resolve(result);
            };
            this.pending = {did, finish};
            timer = setTimeout(() => finish({error: 'timeout'}), this.timeoutMs);
            this.signals.call(this.p, 'sendTasuRequest', {
                sourceAddress: 0xF2, targetAddress: 0x12, serviceID: 0x22, subroutineID: 0,
                udsDataLength: 2, udsData: Buffer.from([did >> 8, did & 255]), deadlockTime: 0
            }, this.timeoutMs).then(r => {
                const verdict = r && typeof r === 'object' ? (r.TasuErrorEnum || Object.keys(r).map(k => r[k]).find(x => typeof x === 'string')) : r;
                if (verdict !== undefined && !['NO_ERROR', 'REQUEST_PENDING', '0', '1'].includes(String(verdict))) finish({error: 'transport_' + String(verdict)});
            }, e => finish({error: String(e)}));
        });
    }
    close() { this.closed = true; if (this.pending) this.pending.finish({error: 'cancelled'}); }
}
module.exports = ReadDme;

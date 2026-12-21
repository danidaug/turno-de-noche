// Chat de voz por proximidad: WebRTC en malla + audio posicional (HRTF) + oclusión por paredes
import { audio } from './audio.js';
import { Q } from './quality.js';

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];

export class Voice {
  constructor(net) {
    this.net = net;
    this.myId = null;
    this.stream = null;
    this.muted = false;
    this.peers = new Map(); // id -> {pc, panner, gain, filter, el, level}
    this.analyser = null; this.level = 0; this.buf = null;
  }

  async initMic() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const src = audio.ctx.createMediaStreamSource(this.stream);
      this.analyser = audio.ctx.createAnalyser(); this.analyser.fftSize = 512;
      this.buf = new Float32Array(this.analyser.fftSize);
      src.connect(this.analyser);
      return true;
    } catch (e) {
      console.warn('Sin micrófono:', e);
      return false;
    }
  }

  setMuted(m) {
    this.muted = m;
    this.stream?.getAudioTracks().forEach(t => t.enabled = !m);
  }

  // nivel del micro (0..1) -> también lo oye el monstruo
  micLevel() {
    if (!this.analyser || this.muted) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    let s = 0; for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    const rms = Math.sqrt(s / this.buf.length);
    const lvl = Math.min(1, Math.max(0, (rms - 0.01) * 9));
    this.level += (lvl - this.level) * 0.4;
    return this.level;
  }

  // la regla: el id menor inicia la oferta
  connectTo(id) {
    if (id === this.myId || this.peers.has(id)) return;
    const peer = this.createPeer(id);
    if (this.myId < id) this.makeOffer(peer);
  }

  createPeer(id) {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const peer = { id, pc, panner: null, gain: null, filter: null, el: null, makingOffer: false };
    this.peers.set(id, peer);
    if (this.stream) this.stream.getTracks().forEach(t => pc.addTrack(t, this.stream));
    else pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.onicecandidate = (e) => { if (e.candidate) this.net.send({ t: 'rtc', to: id, data: { cand: e.candidate } }); };
    pc.ontrack = (e) => this.attachStream(peer, e.streams[0] || new MediaStream([e.track]));
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') pc.restartIce?.(); };
    return peer;
  }

  async makeOffer(peer) {
    try {
      peer.makingOffer = true;
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      this.net.send({ t: 'rtc', to: peer.id, data: { sdp: peer.pc.localDescription } });
    } finally { peer.makingOffer = false; }
  }

  async onSignal(from, data) {
    let peer = this.peers.get(from);
    if (!peer) peer = this.createPeer(from);
    const pc = peer.pc;
    try {
      if (data.sdp) {
        await pc.setRemoteDescription(data.sdp);
        if (data.sdp.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          this.net.send({ t: 'rtc', to: from, data: { sdp: pc.localDescription } });
        }
      } else if (data.cand) {
        await pc.addIceCandidate(data.cand).catch(() => { });
      }
    } catch (e) { console.warn('rtc', e); }
  }

  attachStream(peer, stream) {
    const ctx = audio.ctx;
    // Chrome necesita que el stream remoto esté en un <audio> para que WebAudio reciba datos
    const el = new Audio(); el.srcObject = stream; el.muted = true; el.play().catch(() => { });
    const src = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain(); gain.gain.value = 1;
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 20000;
    const panner = ctx.createPanner();
    panner.panningModel = Q.hrtf ? 'HRTF' : 'equalpower'; panner.distanceModel = 'linear'; panner.refDistance = 1.5; panner.maxDistance = 22; panner.rolloffFactor = 1;
    const flat = ctx.createGain(); flat.gain.value = 0; // salida no posicional (sala de espera / muertos)
    src.connect(filter).connect(gain);
    gain.connect(panner).connect(audio.voiceBus);
    src.connect(flat).connect(audio.voiceBus);
    Object.assign(peer, { el, src, gain, filter, panner, flat });
    // medidor de quien habla
    const an = ctx.createAnalyser(); an.fftSize = 256; src.connect(an);
    peer.analyser = an; peer.abuf = new Float32Array(256);
  }

  peerLevel(id) {
    const p = this.peers.get(id); if (!p?.analyser) return 0;
    p.analyser.getFloatTimeDomainData(p.abuf);
    let s = 0; for (let i = 0; i < p.abuf.length; i++) s += p.abuf[i] ** 2;
    return Math.min(1, Math.sqrt(s / p.abuf.length) * 10);
  }

  // mode: 'flat' (sala de espera), 'pos' (posicional), 'mute'
  setPeer(id, mode, pos, occluded) {
    const p = this.peers.get(id); if (!p?.panner) return;
    const t = audio.ctx.currentTime;
    p.flat.gain.setTargetAtTime(mode === 'flat' ? 1 : 0, t, .05);
    p.gain.gain.setTargetAtTime(mode === 'pos' ? 1 : 0, t, .05);
    if (mode === 'pos' && pos) {
      p.panner.positionX.setTargetAtTime(pos.x, t, .03);
      p.panner.positionY.setTargetAtTime(pos.y, t, .03);
      p.panner.positionZ.setTargetAtTime(pos.z, t, .03);
      p.filter.frequency.setTargetAtTime(occluded ? 700 : 20000, t, .1);
    }
  }

  remove(id) {
    const p = this.peers.get(id); if (!p) return;
    try { p.pc.close(); } catch { }
    p.src?.disconnect(); p.panner?.disconnect(); p.flat?.disconnect();
    if (p.el) p.el.srcObject = null;
    this.peers.delete(id);
  }
}

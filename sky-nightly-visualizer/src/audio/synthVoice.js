/**
 * Fallback Web Audio synthesizers:
 * 1. Sustained ADSR + delayed Vibrato LFO (shared by live hold & scheduled/offline playback).
 * 2. Plucked / percussive synth voices (bass, bell, guitar, piano).
 */

import { KEY_SEMITONES } from '../config/skyConstants.js';
import {
  INSTRUMENT_BASE_MIDI,
  getSustainedTimbreConfig,
  getPluckedTimbreFamily
} from '../config/instruments.js';

/**
 * Build sustained ADSR + delayed Vibrato synth graph.
 * When holdSec === 0, starts indefinitely for live press-and-hold (released via releaseLiveNote).
 */
export function buildSustainedSynthNodes(
  instKey,
  keyIndex,
  semitone,
  startTime,
  dest,
  targetCtx,
  holdSec = 0,
  isMidFadeIn = false
) {
  const baseMidi = INSTRUMENT_BASE_MIDI[instKey] ?? 60;
  const midi = baseMidi + KEY_SEMITONES[keyIndex] + semitone;
  const freq = 440 * Math.pow(2, (midi - 69) / 12);
  const cfg = getSustainedTimbreConfig(instKey);

  const filter = targetCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.setValueAtTime(1.1, startTime);

  const env = targetCtx.createGain();
  const nodes = [];
  const cleanupNodes = [filter, env];

  // Vibrato LFO (delayed onset for natural bowing/breath expression)
  const lfo = targetCtx.createOscillator();
  const lfoGain = targetCtx.createGain();
  cleanupNodes.push(lfo, lfoGain);
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(cfg.vibRate, startTime);
  lfoGain.gain.setValueAtTime(0, startTime);
  const vibStart = startTime + (isMidFadeIn ? 0.05 : cfg.vibDelay);
  lfoGain.gain.setValueAtTime(0, vibStart);
  lfoGain.gain.linearRampToValueAtTime(cfg.vibDepthCents, vibStart + 0.28);
  lfo.connect(lfoGain);
  nodes.push(lfo);

  if (cfg.family === 'violin') {
    const oscA = targetCtx.createOscillator();
    const oscB = targetCtx.createOscillator();
    const oscC = targetCtx.createOscillator();
    const gA = targetCtx.createGain();
    const gB = targetCtx.createGain();
    const gC = targetCtx.createGain();
    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';
    oscC.type = 'triangle';
    oscA.frequency.setValueAtTime(freq, startTime);
    oscB.frequency.setValueAtTime(freq, startTime);
    oscC.frequency.setValueAtTime(freq, startTime);
    oscA.detune.setValueAtTime(-4.5, startTime);
    oscB.detune.setValueAtTime(4.5, startTime);
    gA.gain.setValueAtTime(0.36, startTime);
    gB.gain.setValueAtTime(0.36, startTime);
    gC.gain.setValueAtTime(0.28, startTime);

    lfoGain.connect(oscA.detune);
    lfoGain.connect(oscB.detune);
    lfoGain.connect(oscC.detune);

    oscA.connect(gA); gA.connect(filter);
    oscB.connect(gB); gB.connect(filter);
    oscC.connect(gC); gC.connect(filter);
    filter.frequency.setValueAtTime(Math.min(cfg.cutoff, freq * 5.2), startTime);
    nodes.push(oscA, oscB, oscC);
    cleanupNodes.push(oscA, oscB, oscC, gA, gB, gC);
  } else if (cfg.family === 'cello') {
    const oscA = targetCtx.createOscillator();
    const oscB = targetCtx.createOscillator();
    const oscC = targetCtx.createOscillator();
    const gA = targetCtx.createGain();
    const gB = targetCtx.createGain();
    const gC = targetCtx.createGain();
    oscA.type = 'sawtooth';
    oscB.type = 'triangle';
    oscC.type = 'sine';
    oscA.frequency.setValueAtTime(freq, startTime);
    oscB.frequency.setValueAtTime(freq, startTime);
    oscC.frequency.setValueAtTime(freq, startTime);
    oscA.detune.setValueAtTime(-3.2, startTime);
    oscB.detune.setValueAtTime(3.2, startTime);
    gA.gain.setValueAtTime(0.42, startTime);
    gB.gain.setValueAtTime(0.35, startTime);
    gC.gain.setValueAtTime(0.32, startTime);

    lfoGain.connect(oscA.detune);
    lfoGain.connect(oscB.detune);
    lfoGain.connect(oscC.detune);

    oscA.connect(gA); gA.connect(filter);
    oscB.connect(gB); gB.connect(filter);
    oscC.connect(gC); gC.connect(filter);
    filter.frequency.setValueAtTime(Math.min(cfg.cutoff, freq * 4.5), startTime);
    nodes.push(oscA, oscB, oscC);
    cleanupNodes.push(oscA, oscB, oscC, gA, gB, gC);
  } else if (cfg.family === 'woodwind') {
    const oscA = targetCtx.createOscillator();
    const oscB = targetCtx.createOscillator();
    const gA = targetCtx.createGain();
    const gB = targetCtx.createGain();
    oscA.type = 'sine';
    oscB.type = 'triangle';
    oscA.frequency.setValueAtTime(freq, startTime);
    oscB.frequency.setValueAtTime(freq * 2, startTime);
    gA.gain.setValueAtTime(0.78, startTime);
    gB.gain.setValueAtTime(0.16, startTime);

    lfoGain.connect(oscA.detune);
    lfoGain.connect(oscB.detune);

    oscA.connect(gA); gA.connect(filter);
    oscB.connect(gB); gB.connect(filter);
    filter.frequency.setValueAtTime(Math.min(cfg.cutoff, freq * 4.2), startTime);
    nodes.push(oscA, oscB);
    cleanupNodes.push(oscA, oscB, gA, gB);
  } else if (cfg.family === 'brass') {
    const oscA = targetCtx.createOscillator();
    const oscB = targetCtx.createOscillator();
    const gA = targetCtx.createGain();
    const gB = targetCtx.createGain();
    oscA.type = 'sawtooth';
    oscB.type = 'triangle';
    oscA.frequency.setValueAtTime(freq, startTime);
    oscB.frequency.setValueAtTime(freq, startTime);
    oscA.detune.setValueAtTime(-2.5, startTime);
    oscB.detune.setValueAtTime(2.5, startTime);
    gA.gain.setValueAtTime(0.58, startTime);
    gB.gain.setValueAtTime(0.36, startTime);

    lfoGain.connect(oscA.detune);
    lfoGain.connect(oscB.detune);

    oscA.connect(gA); gA.connect(filter);
    oscB.connect(gB); gB.connect(filter);
    filter.frequency.setValueAtTime(Math.max(420, freq * 1.4), startTime);
    filter.frequency.linearRampToValueAtTime(Math.min(cfg.cutoff, freq * 5.0), startTime + 0.08);
    nodes.push(oscA, oscB);
    cleanupNodes.push(oscA, oscB, gA, gB);
  } else {
    const oscA = targetCtx.createOscillator();
    const oscB = targetCtx.createOscillator();
    const oscC = targetCtx.createOscillator();
    const gA = targetCtx.createGain();
    const gB = targetCtx.createGain();
    const gC = targetCtx.createGain();
    oscA.type = 'sine';
    oscB.type = 'triangle';
    oscC.type = 'sine';
    oscA.frequency.setValueAtTime(freq, startTime);
    oscB.frequency.setValueAtTime(freq, startTime);
    oscC.frequency.setValueAtTime(freq * 2, startTime);
    oscB.detune.setValueAtTime(5, startTime);
    gA.gain.setValueAtTime(0.55, startTime);
    gB.gain.setValueAtTime(0.32, startTime);
    gC.gain.setValueAtTime(0.14, startTime);

    lfoGain.connect(oscA.detune);
    lfoGain.connect(oscB.detune);
    lfoGain.connect(oscC.detune);

    oscA.connect(gA); gA.connect(filter);
    oscB.connect(gB); gB.connect(filter);
    oscC.connect(gC); gC.connect(filter);
    filter.frequency.setValueAtTime(Math.min(cfg.cutoff, freq * 4.0), startTime);
    nodes.push(oscA, oscB, oscC);
    cleanupNodes.push(oscA, oscB, oscC, gA, gB, gC);
  }

  filter.connect(env);
  env.connect(dest);

  const effHold = holdSec > 0
    ? (isMidFadeIn ? holdSec : Math.max(holdSec, 0.18))
    : 0;
  const effAttack = effHold > 0
    ? Math.min(isMidFadeIn ? 0.06 : cfg.attack, Math.max(0.015, effHold * 0.32))
    : cfg.attack;
  const isShortTap = holdSec > 0 && holdSec < 0.22;
  const effRelease = isShortTap
    ? Math.max(cfg.release + 0.12, 0.30)
    : Math.max(cfg.release + 0.06, 0.22);

  const attackEnd = startTime + effAttack;
  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(cfg.level, attackEnd);

  if (effHold > 0) {
    const releaseStart = Math.max(attackEnd + 0.005, startTime + effHold);
    env.gain.setValueAtTime(cfg.level, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + effRelease);

    for (const nd of nodes) {
      nd.start(startTime);
      nd.stop(releaseStart + effRelease + 0.04);
    }
  } else {
    for (const nd of nodes) nd.start(startTime);
  }

  return {
    nodes,
    cleanupNodes,
    gain: env,
    startTime,
    attackEnd,
    peakLevel: cfg.level,
    minHoldSec: 0.18,
    releaseSec: Math.max(cfg.release + 0.06, 0.22),
    tapReleaseSec: Math.max(cfg.release + 0.12, 0.30),
    released: false
  };
}

/**
 * Schedule a one-shot plucked or percussive fallback synth voice.
 */
export function schedulePluckedSynth(instKey, keyIndex, semitone, startTime, dest, targetCtx) {
  const baseMidi = INSTRUMENT_BASE_MIDI[instKey] ?? 60;
  const midi = baseMidi + KEY_SEMITONES[keyIndex] + semitone;
  const freq = 440 * Math.pow(2, (midi - 69) / 12);
  const family = getPluckedTimbreFamily(instKey);

  const osc1 = targetCtx.createOscillator();
  const osc2 = targetCtx.createOscillator();
  const filter = targetCtx.createBiquadFilter();
  const env = targetCtx.createGain();
  const osc2Gain = targetCtx.createGain();

  let dur = 1.6;
  if (family === 'bass') {
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    osc2Gain.gain.setValueAtTime(0.45, startTime);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(1200, freq * 5.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, freq * 1.8), startTime + 0.45);
    dur = 1.9;
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.68, startTime + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + dur);
  } else if (family === 'bell') {
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 3, startTime);
    osc2Gain.gain.setValueAtTime(0.18, startTime);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(8000, freq * 8), startTime);
    dur = 1.8;
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.46, startTime + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + dur);
  } else if (family === 'guitar') {
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq, startTime);
    osc2Gain.gain.setValueAtTime(0.55, startTime);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(4800, freq * 6.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.4), startTime + 0.35);
    dur = 1.45;
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.42, startTime + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + dur);
  } else {
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    osc2Gain.gain.setValueAtTime(0.24, startTime);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(6200, freq * 7.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(450, freq * 2.0), startTime + 0.65);
    dur = 1.75;
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.48, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + dur);
  }

  osc1.connect(filter);
  osc2.connect(osc2Gain);
  osc2Gain.connect(filter);
  filter.connect(env);
  env.connect(dest);

  osc1.start(startTime);
  osc2.start(startTime);
  osc1.stop(startTime + dur + 0.04);
  osc2.stop(startTime + dur + 0.04);

  return { nodes: [osc1, osc2], cleanupNodes: [osc1, osc2, osc2Gain, filter, env], gain: env };
}

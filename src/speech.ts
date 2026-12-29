import { useSyncExternalStore } from 'react'

/** Reads replies aloud with the voices built into the phone or computer. */
export const canSpeak = 'speechSynthesis' in window

export interface SpeechSettings {
  auto: boolean
  /** Empty means the device picks */
  voice: string
  rate: number
}

const DEFAULTS: SpeechSettings = { auto: false, voice: '', rate: 1 }

export function loadSettings(): SpeechSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('speech') ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

export function saveSettings(settings: SpeechSettings) {
  try {
    localStorage.setItem('speech', JSON.stringify(settings))
  } catch {
    // Storage blocked: the settings just won't be remembered.
  }
}

/** Voices for this device's language, or every voice if there are none. */
export function listVoices(): SpeechSynthesisVoice[] {
  if (!canSpeak) return []
  const all = speechSynthesis.getVoices()
  const language = navigator.language.slice(0, 2).toLowerCase()
  const matching = all.filter((v) => v.lang.toLowerCase().startsWith(language))
  return matching.length > 0 ? matching : all
}

function pickVoice(wanted: string): SpeechSynthesisVoice | undefined {
  const chosen = wanted && speechSynthesis.getVoices().find((v) => v.voiceURI === wanted)
  if (chosen) return chosen
  // Unless asked otherwise, use a voice that keeps the text on this device.
  const local = listVoices().filter((v) => v.localService)
  return local.find((v) => v.default) ?? local.find((v) => v.lang === navigator.language) ?? local[0]
}

let speaking: string | null = null
/** Held on to because some browsers go silent if these are cleaned up mid-speech. */
let queue: SpeechSynthesisUtterance[] = []
const listeners = new Set<() => void>()

function setSpeaking(id: string | null) {
  speaking = id
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The id of whatever is being read out now, or null. */
export const useSpeaking = () => useSyncExternalStore(subscribe, () => speaking)

export function stopSpeaking() {
  if (!canSpeak) return
  queue = []
  speechSynthesis.cancel()
  if (speaking !== null) setSpeaking(null)
}

export function speak(id: string, text: string) {
  if (!canSpeak) return
  stopSpeaking()
  const { voice: wanted, rate } = loadSettings()
  const voice = pickVoice(wanted)
  const utterances = splitText(text).map((part) => {
    const utterance = new SpeechSynthesisUtterance(part)
    if (voice) {
      utterance.voice = voice
      utterance.lang = voice.lang
    }
    utterance.rate = rate
    return utterance
  })
  const last = utterances.at(-1)
  if (!last) return
  const finish = () => {
    // Ignore a late event from something that has already been replaced.
    if (queue === utterances) stopSpeaking()
  }
  last.onend = finish
  for (const utterance of utterances) utterance.onerror = finish
  queue = utterances
  setSpeaking(id)
  for (const utterance of utterances) speechSynthesis.speak(utterance)
}

/** iPhones only allow speech that starts from a tap, so use the tap on Send to unlock it. */
export function unlockSpeech() {
  if (canSpeak && loadSettings().auto) speechSynthesis.speak(new SpeechSynthesisUtterance(''))
}

/** Some browsers cut off long passages, so speak a sentence or so at a time. */
export function splitText(text: string, max = 200): string[] {
  const parts: string[] = []
  for (const line of text.split('\n')) {
    let part = ''
    for (const word of line.split(/\s+/).filter(Boolean)) {
      if (part && part.length + word.length + 1 > max) {
        parts.push(part)
        part = ''
      }
      part += (part ? ' ' : '') + word
      if (part.length > 80 && /[.!?]["')]?$/.test(word)) {
        parts.push(part)
        part = ''
      }
    }
    if (part) parts.push(part)
  }
  return parts
}

const BLOCKS = 'h1, h2, h3, h4, h5, h6, p, li, tr, summary, div, section'

/** Turns a formatted reply into words worth hearing: no code, diagrams, links or emoji. */
export function spokenText(source: Element): string {
  const copy = source.cloneNode(true) as Element
  for (const el of copy.querySelectorAll('svg, script, style')) el.remove()
  for (const el of copy.querySelectorAll('pre')) el.replaceWith('\nCode example, shown on screen.\n')
  for (const el of copy.querySelectorAll('td, th')) el.append(', ')
  for (const el of copy.querySelectorAll(BLOCKS)) {
    el.prepend('\n')
    el.append('\n')
  }
  return (copy.textContent ?? '')
    .replace(/\[\d+\]/g, '')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').replace(/[\s,]+$/, '').trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .join('\n')
}

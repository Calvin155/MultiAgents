import { useEffect, useRef, useState } from 'react'
import { canSpeak, listVoices, loadSettings, saveSettings, speak, type SpeechSettings, stopSpeaking, useSpeaking } from './speech.ts'

export function SpeakButton({ id, getText }: { id: string; getText: () => string }) {
  const speaking = useSpeaking() === id
  if (!canSpeak) return null
  return (
    <button type="button" className="speak" onClick={() => (speaking ? stopSpeaking() : speak(id, getText()))}>
      {speaking ? 'Stop reading' : 'Read aloud'}
    </button>
  )
}

export function VoiceSettings() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [settings, setSettings] = useState(loadSettings)
  const [voices, setVoices] = useState(listVoices)
  const testing = useSpeaking() === 'test'

  // Browsers load their voices late, and tell us when they are ready.
  useEffect(() => {
    if (!canSpeak) return
    const update = () => setVoices(listVoices())
    speechSynthesis.addEventListener?.('voiceschanged', update)
    return () => speechSynthesis.removeEventListener?.('voiceschanged', update)
  }, [])

  if (!canSpeak) return null

  function change(update: Partial<SpeechSettings>) {
    const next = { ...settings, ...update }
    setSettings(next)
    saveSettings(next)
  }

  function open() {
    setVoices(listVoices())
    dialog.current?.showModal()
  }

  return (
    <>
      <button type="button" className="voice-open" onClick={open}>Voice settings</button>
      <dialog ref={dialog} className="voice" aria-labelledby="voice-title" onClose={() => testing && stopSpeaking()}>
        <h2 id="voice-title">Voice</h2>
        <label className="voice-auto">
          <input type="checkbox" checked={settings.auto} onChange={(e) => change({ auto: e.target.checked })} />
          Read new replies aloud
        </label>
        <label>
          Voice
          <select value={settings.voice} onChange={(e) => change({ voice: e.target.value })}>
            <option value="">Automatic</option>
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name}{v.localService ? '' : ' (online)'}
              </option>
            ))}
          </select>
        </label>
        <label>
          Speed
          <select value={settings.rate} onChange={(e) => change({ rate: Number(e.target.value) })}>
            <option value={0.8}>Slow</option>
            <option value={1}>Normal</option>
            <option value={1.25}>Fast</option>
            <option value={1.5}>Very fast</option>
          </select>
        </label>
        {voices.length === 0 && <p>No voices found. Check the text to speech settings on this device.</p>}
        {voices.some((v) => !v.localService) && (
          <p>Voices marked "online" send the text to the company that makes the browser.</p>
        )}
        <div className="voice-actions">
          <button
            type="button"
            className="key"
            onClick={() => (testing ? stopSpeaking() : speak('test', 'Hello! This is how I will read your replies.'))}
          >
            {testing ? 'Stop' : 'Test voice'}
          </button>
          <button type="button" className="key key-main" onClick={() => dialog.current?.close()}>Done</button>
        </div>
      </dialog>
    </>
  )
}

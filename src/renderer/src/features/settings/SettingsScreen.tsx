import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  NeuCard,
  NeuButton,
  NeuSelect,
  Spinner,
  Toast,
  useToast,
  cx
} from '../../components/ui'
import { IconSpotify, IconYoutube, IconSparkle, IconLab, IconWave } from '../../components/ui/icons'
import { api, isError } from '../../lib/api'
import { SettingField } from './SettingField'
import { LOCALES, LOCALE_NAMES } from '@shared/i18n'
import { useStrings } from '../../lib/i18n'
import type { Catalog } from '@shared/i18n/catalogs'
import type { IntegrationStatus, SettingView, SettingsSnapshot } from '@shared/types'

/** The folders the user is allowed to move; the database stays with the app. */
type LibraryFolder = 'gptabs' | 'songs' | 'stems'

/**
 * Labels and help for each configurable setting.
 *
 * Kept as data rather than as markup so the screen is a loop instead of two
 * hundred lines of repeated JSX, and so adding a provider is one entry.
 */
function fieldsFor(
  f: Catalog['settings']['fields']
): Record<string, { label: string; hint?: string; placeholder?: string }> {
  return {
    spotifyClientId: { label: f.spotifyClientId, hint: f.spotifyClientIdHint },
    spotifyRedirectUri: { label: f.spotifyRedirectUri, hint: f.spotifyRedirectUriHint },
    youtubeApiKey: { label: f.youtubeApiKey, hint: f.youtubeApiKeyHint },
    ugUsername: { label: f.ugUsername, hint: f.ugUsernameHint },
    ugPassword: { label: f.ugPassword, hint: f.ugPasswordHint },
    geminiApiKey: { label: f.geminiApiKey, hint: 'aistudio.google.com/apikey' },
    geminiModel: { label: f.geminiModel },
    openaiApiKey: { label: f.openaiApiKey, hint: 'platform.openai.com/api-keys' },
    openaiModel: { label: f.openaiModel },
    openaiBaseUrl: { label: f.openaiBaseUrl, hint: f.openaiBaseUrlHint },
    groqApiKey: { label: f.groqApiKey, hint: 'console.groq.com/keys' },
    groqModel: { label: f.groqModel },
    ollamaBaseUrl: { label: f.ollamaBaseUrl, hint: f.ollamaBaseUrlHint },
    ollamaModel: { label: f.ollamaModel, placeholder: f.ollamaModelPlaceholder },
    labUrl: { label: f.labUrl },
    demucsModel: { label: f.demucsModel, hint: f.demucsModelHint },
    demucsSegment: { label: f.demucsSegment, hint: f.demucsSegmentHint },
    ffmpegPath: { label: f.ffmpegPath, hint: f.ffmpegPathHint }
  }
}

const PROVIDERS = ['gemini', 'openai', 'groq', 'ollama'] as const

function Row({
  icon,
  title,
  ok,
  detail,
  action,
  hint
}: {
  icon: ReactNode
  title: string
  ok: boolean
  detail: string
  action?: ReactNode
  hint?: string
}): ReactNode {
  return (
    <NeuCard className="p-4">
      <div className="flex flex-wrap items-center gap-4">
        <div className="neu-inset grid h-12 w-12 shrink-0 place-items-center rounded-[16px]">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{title}</span>
            <span className={cx('h-2 w-2 rounded-full', ok ? 'bg-ok' : 'bg-danger')} />
          </div>
          <div className="text-txt-dim mt-0.5 text-xs">{detail}</div>
          {hint && <div className="text-txt-micro mt-1.5 text-[11px] leading-snug">{hint}</div>}
        </div>
        {action}
      </div>
    </NeuCard>
  )
}

/** A collapsible group of settings. Closed by default: most people touch one. */
function Group({
  title,
  subtitle,
  children,
  defaultOpen = false
}: {
  title: string
  subtitle?: string
  children: ReactNode
  defaultOpen?: boolean
}): ReactNode {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <NeuCard className="p-4">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <div>
          <div className="micro-label">{title}</div>
          {subtitle && <div className="text-txt-micro mt-1 text-[11px]">{subtitle}</div>}
        </div>
        <span className="text-txt-micro text-xs">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="divide-edge mt-2 divide-y">{children}</div>}
    </NeuCard>
  )
}

export function SettingsScreen(): ReactNode {
  const str = useStrings()
  const { toast, show, clear } = useToast()
  /*
   * FFmpeg is the app's one outside dependency, and "install it and put it on
   * your PATH" is exactly where someone who does not use a terminal stops. The
   * download is the same one the Lab uses, so this is a button rather than a
   * paragraph of instructions.
   */
  const [ffmpeg, setFfmpeg] = useState<string | null>(null)

  useEffect(() => {
    return api.tools.onProgress((progress) => {
      if (progress.status === 'downloading') {
        const pct = progress.totalBytes
          ? ` ${Math.round((progress.receivedBytes / progress.totalBytes) * 100)}%`
          : ''
        setFfmpeg(`${str.settings.ffmpegDownloading}${pct}`)
      } else if (progress.status === 'extracting') {
        setFfmpeg(str.settings.ffmpegInstalling)
      }
    })
  }, [])

  const installFfmpeg = async (): Promise<void> => {
    setFfmpeg(str.settings.ffmpegDownloading)
    const res = await api.tools.installFfmpeg()
    setFfmpeg(null)
    if (isError(res)) show(res.error, 'danger')
    else show(str.settings.ffmpegInstalled, 'ok')
    await refresh()
  }
  const [status, setStatus] = useState<IntegrationStatus | null>(null)
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null)
  const [paths, setPaths] = useState<{
    gptabs: string
    songs: string
    stems: string
    db: string
  } | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [testing, setTesting] = useState<string | null>(null)
  const [probe, setProbe] = useState<Record<string, { ok: boolean; detail: string }>>({})

  const refresh = useCallback(async (): Promise<void> => {
    const [next, snap, folders] = await Promise.all([
      api.status.integrations(),
      api.settings.get(),
      api.library.paths()
    ])
    setStatus(next)
    setSnapshot(snap)
    setPaths(folders)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const byKey = (key: string): SettingView | undefined =>
    snapshot?.settings.find((s) => s.key === key)

  const save = async (key: string, value: string): Promise<void> => {
    const res = await api.settings.set({ [key]: value })
    if (!res.ok) {
      show(res.error ?? str.settings.saveFailed, 'danger')
      return
    }
    show(str.settings.saved, 'ok')
    await refresh()
  }

  const test = async (provider: string): Promise<void> => {
    setTesting(provider)
    try {
      const res = await api.settings.testProvider(provider)
      setProbe((prev) => ({ ...prev, [provider]: res }))
    } catch (err) {
      setProbe((prev) => ({
        ...prev,
        [provider]: { ok: false, detail: err instanceof Error ? err.message : str.settings.testFailed }
      }))
    } finally {
      setTesting(null)
      await refresh()
    }
  }

  const connectSpotify = async (): Promise<void> => {
    setConnecting(true)
    show(str.settings.connecting)
    try {
      const res = await api.spotify.connect()
      if (res.ok) show(str.settings.connected, 'ok')
      else show(res.error ?? str.settings.connectFailed, 'danger')
      await refresh()
    } catch (err) {
      show(err instanceof Error ? err.message : str.settings.connectFailed, 'danger')
    } finally {
      setConnecting(false)
    }
  }

  /** Pick a folder and restart into it; the main process owns both halves. */
  const changeFolder = async (key: LibraryFolder): Promise<void> => {
    const picked = await api.shell.pickFolder()
    if (!picked) return
    show(str.settings.folderSaved, 'ok')
    await api.library.setPaths({ [key]: picked })
  }

  if (!status || !snapshot) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner size={28} />
      </div>
    )
  }

  const noEncryption = snapshot.encryption.available ? undefined : snapshot.encryption.hint

  const fields = fieldsFor(str.settings.fields)
  const field = (key: string): ReactNode => {
    const view = byKey(key)
    if (!view) return null
    return (
      <SettingField
        key={key}
        view={view}
        disabled={noEncryption}
        onSave={(value) => save(key, value)}
        {...fields[key]}
      />
    )
  }

  /* What is still missing, in the order it hurts. FFmpeg first: it is the only
     hard requirement, and without it audio import throws with no warning. */
  const todo = [
    !status.ffmpeg.available && str.settings.todoFfmpeg,
    !status.llm.configured && str.settings.todoLlm,
    !status.spotify.configured && str.settings.todoSpotify,
    !status.youtube.configured && str.settings.todoYoutube
  ].filter(Boolean) as string[]

  return (
    <div className="scroll-area h-full px-6 pb-4">
      <h1 className="mb-1 text-xl font-bold">{str.settings.title}</h1>
      <p className="text-txt-dim mb-5 text-sm">
        {str.settings.intro}
      </p>

      {todo.length > 0 && (
        <NeuCard className="mb-5 p-4">
          <div className="micro-label mb-2">{str.settings.firstSteps}</div>
          <ul className="space-y-1.5 text-xs">
            {todo.map((item) => (
              <li key={item} className="text-txt-dim flex items-start gap-2">
                <span className="text-txt-micro mt-0.5">○</span>
                {item}
              </li>
            ))}
          </ul>
          <p className="text-txt-micro mt-3 text-[11px] leading-snug">
            {str.settings.firstStepsHint}
          </p>
        </NeuCard>
      )}

      {!snapshot.encryption.available && (
        <NeuCard className="mb-5 p-4">
          <div className="text-danger micro-label mb-1">{str.settings.noEncryption}</div>
          <p className="text-txt-dim text-xs leading-snug">
            {snapshot.encryption.hint} {str.settings.noEncryptionBody}
          </p>
        </NeuCard>
      )}

      <div className="mb-5 space-y-3">
        <Row
          icon={<IconWave width={20} height={20} className="text-txt-micro" />}
          title={str.settings.groupFfmpeg}
          ok={status.ffmpeg.available}
          detail={status.ffmpeg.version ?? str.settings.ffmpegMissing}
          hint={str.settings.ffmpegHint}
          action={
            status.ffmpeg.available ? undefined : (
              <NeuButton variant="accent" onClick={installFfmpeg} disabled={ffmpeg !== null}>
                {ffmpeg ? ffmpeg : str.settings.ffmpegInstall}
              </NeuButton>
            )
          }
        />

        <Row
          icon={<IconSpotify width={20} height={20} className="text-txt-micro" />}
          title={str.settings.groupSpotify}
          ok={status.spotify.connected}
          detail={status.spotify.detail}
          hint={str.settings.spotifyHint}
          action={
            status.spotify.configured ? (
              status.spotify.connected ? (
                <NeuButton
                  onClick={async () => {
                    await api.spotify.disconnect()
                    await refresh()
                    show(str.settings.disconnected)
                  }}
                >
                  {str.settings.disconnect}
                </NeuButton>
              ) : (
                <NeuButton variant="accent" onClick={connectSpotify} disabled={connecting}>
                  {connecting ? <Spinner size={14} /> : str.settings.connect}
                </NeuButton>
              )
            ) : undefined
          }
        />

        <Row
          icon={<IconYoutube width={20} height={20} className="text-txt-micro" />}
          title={str.settings.groupYoutube}
          ok={status.youtube.configured}
          detail={status.youtube.detail}
          hint={str.settings.youtubeQuota(status.youtube.quotaUsedToday, status.youtube.quotaLimit)}
        />

        <Row
          icon={<IconSparkle width={20} height={20} className="text-txt-micro" />}
          title={str.settings.aiRow}
          ok={status.llm.configured}
          detail={status.llm.detail}
          hint={str.settings.llmHint}
        />

        <Row
          icon={<IconLab width={20} height={20} className="text-txt-micro" />}
          title={str.lab.title}
          ok={status.lab.reachable}
          detail={`${status.lab.url} — ${status.lab.detail}`}
          hint={
            status.lab.reachable
              ? str.settings.labGpu(status.lab.gpu ?? str.settings.labGpuUnknown)
              : str.settings.labOffline
          }
        />
      </div>

      <div className="mb-5 space-y-3">
        <Group
          title={str.settings.groupAi}
          subtitle={str.settings.groupAiSub}
          defaultOpen={!status.llm.configured}
        >
          <div className="py-3">
            <div className="micro-label mb-2">{str.settings.primaryProvider}</div>
            <NeuSelect
              options={PROVIDERS.map((p) => ({ value: p, label: p }))}
              value={byKey('llmProvider')?.value ?? 'gemini'}
              onChange={(v) => void save('llmProvider', v)}
            />
            <p className="text-txt-micro mt-1.5 text-[11px] leading-snug">
              {str.settings.primaryProviderHint}
            </p>
          </div>

          {(() => {
            const view = byKey('llmFallbackProvider')
            return view ? (
              <SettingField
                view={view}
                label={str.settings.fallback}
                hint={str.settings.fallbackHint}
                onSave={(v) => save('llmFallbackProvider', v)}
              />
            ) : null
          })()}

          {PROVIDERS.map((provider) => (
            <div key={provider} className="py-1">
              <div className="flex items-center justify-between gap-3 pt-3">
                <span className="text-xs font-semibold capitalize">{provider}</span>
                <div className="flex items-center gap-2">
                  {probe[provider] && (
                    <span
                      className={cx(
                        'text-[10px]',
                        probe[provider].ok ? 'text-ok' : 'text-danger'
                      )}
                    >
                      {probe[provider].detail}
                    </span>
                  )}
                  <NeuButton
                    className="!px-3 !py-1 !text-[10px]"
                    disabled={testing === provider}
                    onClick={() => void test(provider)}
                  >
                    {testing === provider ? <Spinner size={11} /> : str.common.test}
                  </NeuButton>
                </div>
              </div>
              {provider === 'gemini' && (
                <>
                  {field('geminiApiKey')}
                  {field('geminiModel')}
                </>
              )}
              {provider === 'openai' && (
                <>
                  {field('openaiApiKey')}
                  {field('openaiModel')}
                  {field('openaiBaseUrl')}
                </>
              )}
              {provider === 'groq' && (
                <>
                  {field('groqApiKey')}
                  {field('groqModel')}
                </>
              )}
              {provider === 'ollama' && (
                <>
                  {field('ollamaBaseUrl')}
                  {field('ollamaModel')}
                </>
              )}
            </div>
          ))}
        </Group>

        <Group title={str.settings.groupSpotify} subtitle={str.settings.groupSpotifySub}>
          {field('spotifyClientId')}
          {field('spotifyRedirectUri')}
        </Group>

        <Group title={str.settings.groupYoutube} subtitle={str.settings.groupYoutubeSub}>
          {field('youtubeApiKey')}
        </Group>

        <Group title="Ultimate Guitar" subtitle={str.settings.groupUgSub}>
          {field('ugUsername')}
          {field('ugPassword')}
        </Group>

        <Group title={str.settings.groupLab} subtitle={str.settings.groupLabSub}>
          {field('labUrl')}
          {field('demucsModel')}
          {field('demucsSegment')}
        </Group>

        <Group title={str.settings.groupFfmpeg}>{field('ffmpegPath')}</Group>
      </div>

      <NeuCard className="mb-5 p-4">
        <div className="micro-label mb-3">{str.settings.language}</div>
        <NeuSelect
          options={[
            { value: 'auto', label: str.settings.languageAuto(LOCALE_NAMES[snapshot.locale as never] ?? snapshot.locale) },
            ...LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))
          ]}
          value={byKey('locale')?.value || 'auto'}
          onChange={(v) => void save('locale', v)}
        />
        <p className="text-txt-micro mt-2 text-[11px] leading-snug">
          {str.settings.languageHint}
        </p>
      </NeuCard>

      <NeuCard className="mb-5 p-4">
        <div className="micro-label mb-2">{str.support.title}</div>
        <p className="text-txt-dim mb-3 text-xs leading-snug">{str.support.body}</p>
        <div className="flex flex-wrap gap-2">
          <NeuButton
            variant="accent"
            onClick={() =>
              void api.shell.openExternal('https://github.com/sponsors/paulobrandaodev')
            }
          >
            {str.support.sponsor}
          </NeuButton>
          <NeuButton
            onClick={() => void api.shell.openExternal('https://ko-fi.com/paulobrandaodev')}
          >
            {str.support.kofi}
          </NeuButton>
        </div>
        <div className="text-txt-micro mt-2.5 space-y-1 text-[11px] leading-snug">
          <p>
            <span className="text-txt-dim">{str.support.sponsor}</span> — {str.support.sponsorHint}
          </p>
          <p>
            <span className="text-txt-dim">{str.support.kofi}</span> — {str.support.kofiHint}
          </p>
          <p className="pt-1">{str.support.otherWays}</p>
        </div>
      </NeuCard>

      {paths && (
        <NeuCard className="p-4">
          <div className="micro-label mb-3">{str.settings.folders}</div>
          <div className="space-y-2 text-xs">
            {(
              [
                [str.settings.folderGuitarPro, paths.gptabs, 'gptabs'],
                [str.settings.folderAudio, paths.songs, 'songs'],
                [str.settings.folderStems, paths.stems, 'stems'],
                [str.settings.folderDb, paths.db, null]
              ] as Array<[string, string, LibraryFolder | null]>
            ).map(([label, p, key]) => (
              <div key={label} className="flex items-center gap-3">
                <span className="micro-label w-28 shrink-0">{label}</span>
                <button
                  onClick={() => void api.shell.showItem(p)}
                  className="hover:text-accent-2 min-w-0 flex-1 truncate text-left font-mono text-[11px]"
                  title={p}
                >
                  {p}
                </button>
                {key && (
                  <NeuButton
                    className="!px-2.5 !py-1 !text-[10px]"
                    onClick={() => void changeFolder(key)}
                  >
                    {str.common.change}
                  </NeuButton>
                )}
              </div>
            ))}
          </div>
          <p className="text-txt-micro mt-3 text-[11px] leading-snug">
            {str.settings.foldersHint}
          </p>
        </NeuCard>
      )}

      {toast && <Toast message={toast.message} tone={toast.tone} onDismiss={clear} />}
    </div>
  )
}

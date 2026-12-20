import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { NeuButton, NeuCard, Badge, Spinner, EmptyState, cx } from '../../components/ui'
import { IconDownload, IconWave, IconCheck, IconImport } from '../../components/ui/icons'
import { Modal } from './SetlistDialogs'
import { api, isError, formatDuration } from '../../lib/api'
import { useFormat, useStrings } from '../../lib/i18n'
import type { Catalog } from '@shared/i18n/catalogs'
import type { ArchiveCandidate, DownloadProgress, MediaAssetView, SongView } from '@shared/types'
import { activeGuitarPro, gpSource, guitarProVersions, type GpSource } from '@shared/gpversions'

/**
 * Where a song's files come from.
 *
 * The two halves work differently on purpose, and the dialog says so:
 *
 *  - **Tablatura.** Ultimate Guitar and CifraClub have no public API, so the
 *    app opens the site in a window whose downloads land straight in
 *    `gptabs/`, get imported as the version in use, and close the window. A
 *    pilot does the clicking — CifraClub's "Principal" file, Ultimate Guitar's
 *    most-voted tab — or the user browses and picks another version. The song
 *    keeps every version it was given; the list in the card picks the one used.
 *  - **Áudio.** archive.org has a real API, so that side is fully automatic.
 */

function sizeLabel(bytes: number | null): string {
  if (!bytes) return '—'
  const mb = bytes / 1024 / 1024
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(1)} MB`
}

function ProgressBar({ progress }: { progress: DownloadProgress }): ReactNode {
  const p = useStrings().setlist.sources.progress
  const pct =
    progress.totalBytes && progress.totalBytes > 0
      ? Math.min(100, (progress.receivedBytes / progress.totalBytes) * 100)
      : null

  const label =
    progress.status === 'searching'
      ? (progress.message ?? p.searching)
      : progress.status === 'importing'
      ? p.importing
      : progress.status === 'done'
        ? (progress.message ?? p.done)
        : progress.status === 'error'
          ? (progress.message ?? p.failed)
          : pct !== null
            ? p.percentOf(pct.toFixed(0), sizeLabel(progress.totalBytes))
            : sizeLabel(progress.receivedBytes)

  return (
    <div className="mt-2">
      <div className="neu-inset-sm h-1.5 overflow-hidden rounded-full">
        <div
          className={cx(
            'h-full rounded-full transition-all',
            progress.status === 'error' ? 'bg-danger' : 'gradient-bg'
          )}
          style={{
            width:
              progress.status === 'done' || progress.status === 'error'
                ? '100%'
                : progress.status === 'searching'
                  ? '6%'
                  : `${pct ?? 12}%`
          }}
        />
      </div>
      <div
        className={cx(
          'mt-1 text-[11px]',
          progress.status === 'error' ? 'text-danger' : 'text-txt-dim'
        )}
      >
        {progress.fileName} — {label}
      </div>
    </div>
  )
}

/* --------------------------------------------------------------- tablature */

type Site = 'ultimate' | 'cifraclub'

const SITE_NAMES: Record<string, string> = {
  cifraclub: 'CifraClub',
  ultimate: 'Ultimate Guitar'
}

/** "29.565 downloads", "88 votos", or nothing for a file from disk. */
function versionStats(
  source: GpSource | null,
  str: Catalog['setlist']['sources']['tab'],
  number: (value: number, digits?: number) => string
): string | null {
  if (!source) return null
  if (source.downloads) return str.downloads(number(source.downloads, 0))
  if (source.votes) return str.votes(source.votes)
  return null
}

/**
 * Every Guitar Pro file the song has, and which one the app loads.
 *
 * A download from the tab window becomes the version in use on arrival — it is
 * what the user just went to fetch — and this list is where they switch back.
 */
function GuitarProVersions({
  versions,
  onUse,
  busyId
}: {
  versions: MediaAssetView[]
  onUse: (asset: MediaAssetView) => void
  busyId: number | null
}): ReactNode {
  const t = useStrings().setlist.sources.tab
  const fmt = useFormat()
  const active = activeGuitarPro(versions)
  return (
    <div className="mt-3">
      <div className="micro-label mb-1.5">{t.versions}</div>
      <div className="space-y-1.5">
        {versions.map((v) => {
          const source = gpSource(v)
          const file = v.path.split(/[\\/]/).pop() ?? v.path
          const stats = versionStats(source, t, fmt.number)
          return (
            <div key={v.id} className="neu-inset flex items-center gap-3 rounded-[14px] p-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-semibold">{source?.label || file}</div>
                <div className="text-txt-micro truncate text-[11px]" title={v.path}>
                  {source
                    ? source.site === 'arquivo'
                      ? t.fromFile
                      : (SITE_NAMES[source.site] ?? source.site)
                    : t.fromFolder}
                  {stats ? ` · ${stats}` : ''} · {file}
                </div>
              </div>
              {v.id === active?.id ? (
                <Badge tone="ok">
                  <IconCheck width={11} height={11} /> {t.inUse}
                </Badge>
              ) : (
                <NeuButton
                  className="!px-3 !py-1.5 !text-[11px]"
                  disabled={busyId !== null}
                  onClick={() => onUse(v)}
                >
                  {busyId === v.id ? <Spinner size={12} /> : t.useThis}
                </NeuButton>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function TabSources({
  song,
  progress,
  onChanged
}: {
  song: SongView
  progress: DownloadProgress | null
  onChanged: () => void
}): ReactNode {
  const str = useStrings().setlist.sources
  const t = str.tab
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [versions, setVersions] = useState<MediaAssetView[]>([])
  const [switching, setSwitching] = useState<number | null>(null)

  const loadVersions = useCallback(async () => {
    try {
      setVersions(guitarProVersions(await api.songs.media(song.id)))
    } catch {
      // the list is a convenience; the buttons still work without it
    }
  }, [song.id])

  useEffect(() => {
    void loadVersions()
  }, [loadVersions])

  // a download that finished added (or re-activated) a version
  useEffect(() => {
    if (progress?.kind === 'guitarpro' && progress.status === 'done') void loadVersions()
  }, [progress, loadVersions])

  const open = async (site: Site, mode: 'auto' | 'manual'): Promise<void> => {
    setBusy(`${site}:${mode}`)
    setError(null)
    try {
      const res = await api.sources.openTabBrowser(song.id, site, mode)
      if (isError(res)) setError(res.error)
    } catch (err) {
      setError(err instanceof Error ? err.message : t.openFailed)
    } finally {
      setBusy(null)
    }
  }

  /** Whatever the site would not hand over, the user can still point at. */
  const pickFile = async (): Promise<void> => {
    setBusy('arquivo')
    setError(null)
    try {
      const res = await api.sources.pickTabFile(song.id)
      if (isError(res)) setError(res.error)
      else if ('path' in res) {
        setPicked(res.path.split(/[\\/]/).pop() ?? res.path)
        void loadVersions()
        onChanged()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.importFailed)
    } finally {
      setBusy(null)
    }
  }

  const use = async (asset: MediaAssetView): Promise<void> => {
    setSwitching(asset.id)
    setError(null)
    try {
      const res = await api.sources.useGuitarPro(song.id, asset.id)
      if (isError(res)) setError(res.error)
      else {
        await loadVersions()
        onChanged()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.switchFailed)
    } finally {
      setSwitching(null)
    }
  }

  const spin = (key: string, icon: ReactNode): ReactNode =>
    busy === key ? <Spinner size={14} /> : icon

  return (
    <NeuCard className="p-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="micro-label">{t.title}</div>
        {song.hasGuitarPro && (
          <Badge tone="ok">
            <IconCheck width={11} height={11} /> {str.alreadyHas}
          </Badge>
        )}
      </div>

      <p className="text-txt-dim text-[12px] leading-relaxed">
        {t.intro.start} <b>CifraClub</b> {t.intro.version} <b>Principal</b> {t.intro.noLogin}{' '}
        <b>Ultimate Guitar</b> {t.intro.mostVoted} <code className="text-txt">gptabs/</code>{' '}
        {t.intro.end}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <NeuButton
          variant="accent"
          onClick={() => open('cifraclub', 'auto')}
          disabled={busy !== null}
        >
          <span className="flex items-center gap-2">
            {spin('cifraclub:auto', <IconDownload width={15} height={15} />)}
            CifraClub
          </span>
        </NeuButton>
        <NeuButton onClick={() => open('ultimate', 'auto')} disabled={busy !== null}>
          <span className="flex items-center gap-2">
            {spin('ultimate:auto', <IconDownload width={15} height={15} />)}
            Ultimate Guitar
          </span>
        </NeuButton>
        <NeuButton onClick={pickFile} disabled={busy !== null} title={t.pickTitle}>
          <span className="flex items-center gap-2">
            {spin('arquivo', <IconImport width={15} height={15} />)}
            {t.haveFile}
          </span>
        </NeuButton>
      </div>

      <div className="text-txt-micro mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]">
        <span>{t.otherVersion}</span>
        <button
          className="hover:text-accent-2 underline disabled:opacity-50"
          disabled={busy !== null}
          onClick={() => open('cifraclub', 'manual')}
        >
          CifraClub
        </button>
        <span>{t.or}</span>
        <button
          className="hover:text-accent-2 underline disabled:opacity-50"
          disabled={busy !== null}
          onClick={() => open('ultimate', 'manual')}
        >
          Ultimate Guitar
        </button>
        <span>{t.addsVersion}</span>
      </div>

      {picked && <div className="text-ok mt-2 text-[11px]">{t.added(picked)}</div>}
      {error && <div className="text-danger mt-2 text-[11px]">{error}</div>}
      {progress?.kind === 'guitarpro' && <ProgressBar progress={progress} />}

      {versions.length > 0 && (
        <GuitarProVersions versions={versions} onUse={use} busyId={switching} />
      )}

      <p className="text-txt-micro mt-2.5 text-[11px] leading-snug">
        {t.loginNote}
      </p>
    </NeuCard>
  )
}

/* ------------------------------------------------------------- archive.org */

function AudioSources({
  song,
  progress,
  onChanged
}: {
  song: SongView
  progress: DownloadProgress | null
  onChanged: () => void
}): ReactNode {
  const str = useStrings().setlist.sources
  const a = str.audio
  const [candidates, setCandidates] = useState<ArchiveCandidate[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<string | null>(null)

  const search = useCallback(async () => {
    setCandidates(null)
    setError(null)
    try {
      const res = await api.sources.archiveSearch(song.id)
      if (isError(res)) {
        setError(res.error)
        setCandidates([])
      } else {
        setCandidates(res.candidates)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : a.searchFailed)
      setCandidates([])
    }
  }, [song.id])

  useEffect(() => {
    void search()
  }, [search])

  const download = async (candidate: ArchiveCandidate): Promise<void> => {
    setDownloading(candidate.url)
    setError(null)
    try {
      const res = await api.sources.archiveDownload(song.id, candidate)
      if (isError(res)) setError(res.error)
      else onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : a.downloadFailed)
    } finally {
      setDownloading(null)
    }
  }

  return (
    <NeuCard className="flex min-h-0 flex-col p-4">
      <div className="mb-2 flex items-center justify-between gap-3">
        <div className="micro-label">{a.title}</div>
        <div className="flex items-center gap-2">
          {song.hasAudio && (
            <Badge tone="ok">
              <IconCheck width={11} height={11} /> {str.alreadyHas}
            </Badge>
          )}
          <NeuButton className="!px-3 !py-1.5 !text-[11px]" onClick={search}>
            {a.searchAgain}
          </NeuButton>
        </div>
      </div>

      <p className="text-txt-dim mb-3 text-[12px] leading-relaxed">
        {a.intro.start} <code className="text-txt">songs/</code> {a.intro.end}
      </p>

      {candidates === null && (
        <div className="grid place-items-center py-8">
          <Spinner size={22} />
        </div>
      )}

      {candidates?.length === 0 && (
        <EmptyState
          icon={<IconWave width={24} height={24} />}
          title={a.nothingTitle}
          description={
            error ??
            a.nothingBody
          }
        />
      )}

      {candidates && candidates.length > 0 && (
        <div className="scroll-area ring-room min-h-0 flex-1 space-y-1.5">
          {candidates.map((c) => (
            <div key={c.url} className="neu-inset rounded-[14px] p-2.5">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold">{c.fileName}</div>
                  <div className="text-txt-micro truncate text-[11px]">
                    {c.itemTitle}
                    {c.year ? ` · ${c.year}` : ''} · {c.reason}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge tone={c.ext === '.wav' || c.ext === '.flac' ? 'accent' : 'neutral'}>
                    {c.format}
                  </Badge>
                  <Badge>{sizeLabel(c.sizeBytes)}</Badge>
                  {c.durationS !== null && (
                    <Badge>{formatDuration(Math.round(c.durationS * 1000))}</Badge>
                  )}
                  <NeuButton
                    className="!px-3 !py-1.5 !text-[11px]"
                    disabled={downloading !== null}
                    onClick={() => download(c)}
                  >
                    <span className="flex items-center gap-1.5">
                      {downloading === c.url ? (
                        <Spinner size={12} />
                      ) : (
                        <IconDownload width={13} height={13} />
                      )}
                      {a.download}
                    </span>
                  </NeuButton>
                </div>
              </div>
              {downloading === c.url && progress?.kind === 'audio' && (
                <ProgressBar progress={progress} />
              )}
            </div>
          ))}
        </div>
      )}

      {error && candidates?.length ? (
        <div className="text-danger mt-2 text-[11px]">{error}</div>
      ) : null}
      {progress?.kind === 'audio' && downloading === null && <ProgressBar progress={progress} />}
    </NeuCard>
  )
}

/* ------------------------------------------------------------------ dialog */

export function SourcesDialog({
  song,
  onClose,
  onChanged
}: {
  song: SongView
  onClose: () => void
  onChanged: () => void
}): ReactNode {
  const str = useStrings()
  const [progress, setProgress] = useState<DownloadProgress | null>(null)

  useEffect(() => {
    return api.sources.onProgress((event) => {
      if (event.songId !== song.id) return
      setProgress(event)
      // an import that finished changed the song's files
      if (event.status === 'done') onChanged()
    })
  }, [song.id, onChanged])

  return (
    <Modal title={str.setlist.sources.title(song.title)} onClose={onClose} wide>
      <div className="scroll-area ring-room min-h-0 flex-1 space-y-3">
        <TabSources song={song} progress={progress} onChanged={onChanged} />
        <AudioSources song={song} progress={progress} onChanged={onChanged} />
      </div>
    </Modal>
  )
}

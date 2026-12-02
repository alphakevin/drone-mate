import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { execFile } from 'child_process'
import { app } from 'electron'
import sharp from 'sharp'
import ffmpegPath from 'ffmpeg-static'
import type { MediaBundle } from '@shared/types'

/**
 * Generates and caches 1:1 square cover thumbnails with smart focal-point auto-cropping:
 * - Photos (.JPG / DNG's paired .JPG): sharp attention strategy (libvips saliency auto-crop)
 * - Videos (.LRF proxy -> fallback .MP4): FFmpeg `thumbnail=n=80` picks the best representative
 *   keyframe (skipping dull ground/takeoff frames), piped into sharp attention auto-crop!
 */
export class ThumbnailService {
  private cacheDir: string
  private inFlight = new Map<string, Promise<string | null>>()
  private activeWorkers = 0
  private maxConcurrent = 3
  private queue: Array<() => void> = []

  constructor() {
    this.cacheDir = path.join(app.getPath('userData'), 'thumbs')
    fs.mkdirSync(this.cacheDir, { recursive: true })
  }

  private resolveFfmpeg(): string | null {
    if (!ffmpegPath) return null
    const unpacked = ffmpegPath.replace('app.asar', 'app.asar.unpacked')
    if (fs.existsSync(unpacked)) return unpacked
    if (fs.existsSync(ffmpegPath)) return ffmpegPath
    return null
  }

  private getThumbPath(bundleId: string): string {
    const hash = crypto.createHash('md5').update(bundleId).digest('hex')
    return path.join(this.cacheDir, `${hash}.webp`)
  }

  private async withConcurrency<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeWorkers >= this.maxConcurrent) {
      await new Promise<void>((resolve) => this.queue.push(resolve))
    }
    this.activeWorkers++
    try {
      return await fn()
    } finally {
      this.activeWorkers--
      const next = this.queue.shift()
      if (next) next()
    }
  }

  public async getOrCreateThumbnail(bundle: MediaBundle): Promise<string | null> {
    const outPath = this.getThumbPath(bundle.id)
    if (fs.existsSync(outPath)) return outPath

    const existing = this.inFlight.get(bundle.id)
    if (existing) return existing

    const task = this.withConcurrency(async () => {
      try {
        if (fs.existsSync(outPath)) return outPath
        const ok = await this.generate(bundle, outPath)
        return ok ? outPath : null
      } catch {
        return null
      } finally {
        this.inFlight.delete(bundle.id)
      }
    })

    this.inFlight.set(bundle.id, task)
    return task
  }

  private async generate(bundle: MediaBundle, outPath: string): Promise<boolean> {
    // 1. Photos / Panoramas / Hyperlapses with JPG preview -> ultra-fast sharp attention smart-crop
    const jpgCandidate =
      bundle.sidecars.find((s) => s.ext.toLowerCase() === '.jpg' || s.ext.toLowerCase() === '.jpeg')?.path ||
      (bundle.kind !== 'video' && /\.(jpe?g|png|webp)$/i.test(bundle.masterPath) ? bundle.masterPath : undefined)

    if (jpgCandidate && fs.existsSync(jpgCandidate)) {
      await sharp(jpgCandidate)
        .rotate()
        .resize(440, 440, {
          fit: 'cover',
          position: sharp.strategy.attention
        })
        .webp({ quality: 82 })
        .toFile(outPath)
      return true
    }

    // 2. Video (.LRF proxy first for 10x speed, fallback to .MP4) -> FFmpeg best-frame + sharp attention crop
    const videoSrc = bundle.proxyPath && fs.existsSync(bundle.proxyPath) ? bundle.proxyPath : bundle.masterPath
    const ffmpeg = this.resolveFfmpeg()
    if (!ffmpeg || !fs.existsSync(videoSrc)) return false

    const tmpJpg = `${outPath}.raw.jpg`
    try {
      // Pick the most interesting representative frame among first 80 decoded frames (seeking 1s in to skip black start)
      await new Promise<void>((resolve, reject) => {
        execFile(
          ffmpeg,
          [
            '-y',
            '-ss', '1',
            '-i', videoSrc,
            '-vf', 'thumbnail=n=60,scale=720:-2',
            '-frames:v', '1',
            '-q:v', '3',
            tmpJpg
          ],
          { timeout: 15000 },
          (err) => (err ? reject(err) : resolve())
        )
      })

      if (!fs.existsSync(tmpJpg)) {
        // Fallback for clips shorter than 1 second
        await new Promise<void>((resolve, reject) => {
          execFile(
            ffmpeg,
            ['-y', '-i', videoSrc, '-vf', 'scale=720:-2', '-frames:v', '1', '-q:v', '3', tmpJpg],
            { timeout: 15000 },
            (err) => (err ? reject(err) : resolve())
          )
        })
      }

      if (!fs.existsSync(tmpJpg)) return false

      await sharp(tmpJpg)
        .rotate()
        .resize(440, 440, {
          fit: 'cover',
          position: sharp.strategy.attention
        })
        .webp({ quality: 82 })
        .toFile(outPath)
      return true
    } finally {
      if (fs.existsSync(tmpJpg)) {
        fs.promises.unlink(tmpJpg).catch(() => {})
      }
    }
  }
}

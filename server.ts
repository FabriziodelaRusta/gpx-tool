import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function getMapillaryToken(): string {
  return (process.env.MAPILLARY_ACCESS_TOKEN || '').trim();
}

interface MapillaryFeature {
  id?: string | number;
  captured_at?: number;
  compass_angle?: number;
  computed_compass_angle?: number;
  is_pano?: boolean;
  camera_type?: string;
  sequence?: string;
  thumb_256_url?: string;
  thumb_1024_url?: string;
  thumb_2048_url?: string;
  computed_geometry?: { coordinates?: [number, number] };
  geometry?: { coordinates?: [number, number] };
  creator?: { username?: string };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.get('/api/mapillary/status', (_req, res) => {
    res.json({ configured: Boolean(getMapillaryToken()) });
  });

  app.get('/api/mapillary/photos', async (req, res) => {
    const token = getMapillaryToken();
    if (!token) {
      res.json({ configured: false, items: [] });
      return;
    }

    const rawBbox = typeof req.query.bbox === 'string' ? req.query.bbox : '';
    const parts = rawBbox.split(',').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) {
      res.status(400).json({ error: 'Paramètre bbox invalide (west,south,east,north).' });
      return;
    }

    const [west, south, east, north] = parts;
    if (
      west < -180 || east > 180 || south < -90 || north > 90 ||
      west >= east || south >= north ||
      (east - west) > 0.25 || (north - south) > 0.25
    ) {
      res.status(400).json({ error: 'Emprise bbox hors limites autorisées.' });
      return;
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(500, Math.round(rawLimit)))
      : 300;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    try {
      const url = new URL('https://graph.mapillary.com/images');
      url.searchParams.set(
        'fields',
        'id,captured_at,computed_geometry,geometry,thumb_256_url,thumb_1024_url,thumb_2048_url,compass_angle,computed_compass_angle,is_pano,camera_type,sequence,creator'
      );
      url.searchParams.set('bbox', `${west},${south},${east},${north}`);
      url.searchParams.set('limit', String(limit));

      const upstream = await fetch(url.toString(), {
        headers: {
          Authorization: `OAuth ${token}`,
        },
        signal: controller.signal,
      });

      if (!upstream.ok) {
        const text = await upstream.text().catch(() => '');
        res.status(upstream.status).json({
          configured: true,
          error: `Mapillary API error (${upstream.status})`,
          details: text.slice(0, 200),
          items: [],
        });
        return;
      }

      const payload = (await upstream.json()) as { data?: MapillaryFeature[] };
      const data = Array.isArray(payload?.data) ? payload.data : [];

      const items = data
        .map(img => {
          const coords = img.computed_geometry?.coordinates || img.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) return null;
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const thumbUrl = img.thumb_1024_url || img.thumb_256_url || img.thumb_2048_url || '';
          const fullUrl = img.thumb_2048_url || img.thumb_1024_url || thumbUrl;
          if (!thumbUrl && !fullUrl) return null;
          const id = String(img.id || '');
          const capturedDate = img.captured_at
            ? new Date(img.captured_at).toISOString()
            : '';
          const rawAzimuth = img.computed_compass_angle ?? img.compass_angle;
          const isPano = Boolean(
            img.is_pano ||
            img.camera_type === 'equirectangular' ||
            img.camera_type === 'spherical'
          );
          return {
            id,
            lat,
            lng,
            thumbUrl,
            fullUrl,
            date: capturedDate,
            author: img.creator?.username || 'Contributeur Mapillary',
            azimuth: Number.isFinite(Number(rawAzimuth)) ? Number(rawAzimuth) : null,
            isPano,
            cameraType: img.camera_type || (isPano ? 'equirectangular' : 'perspective'),
            sequence: img.sequence ? String(img.sequence) : '',
            sourceUrl: `https://www.mapillary.com/app/?pKey=${encodeURIComponent(id)}&focus=photo`,
          };
        })
        .filter(Boolean);

      res.json({ configured: true, items });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      res.status(isAbort ? 504 : 502).json({
        configured: true,
        error: isAbort ? 'Délai dépassé Mapillary.' : 'Erreur réseau Mapillary.',
        items: [],
      });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build manquant (exécutez npm run build).');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();

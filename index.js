const { addonBuilder, serveHTTP } = require('stremio-addon-sdk');

const TMDB_KEY = process.env.TMDB_API_KEY;
const TMDB_BASE = 'https://api.themoviedb.org/3';

const cache = new Map();
const CACHE_TTL = 6 * 60 * 60 * 1000;

async function tmdb(path, params = {}) {
  if (!TMDB_KEY) throw new Error('Falta TMDB_API_KEY en variables de entorno');

  const url = new URL(TMDB_BASE + path);
  url.searchParams.set('api_key', TMDB_KEY);
  url.searchParams.set('language', 'es-MX');

  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const key = url.toString();
  const cached = cache.get(key);
  if (cached && cached.exp > Date.now()) return cached.data;

  const res = await fetch(key);
  if (!res.ok) throw new Error(`TMDB error ${res.status}`);
  const data = await res.json();

  cache.set(key, { exp: Date.now() + CACHE_TTL, data });
  return data;
}

async function getImdbId(type, tmdbId) {
  const cacheKey = `imdb:${type}:${tmdbId}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.exp > Date.now()) return cached.data;

  const data = await tmdb(`/${type}/${tmdbId}/external_ids`);
  const imdb = data.imdb_id || null;

  cache.set(cacheKey, { exp: Date.now() + CACHE_TTL, data: imdb });
  return imdb;
}

async function mapWithLimit(items, limit, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += limit) {
    const chunk = items.slice(i, i + limit);
    const res = await Promise.all(chunk.map(fn));
    out.push(...res);
  }
  return out;
}

async function toMetas(results, type) {
  const mapped = await mapWithLimit(results.slice(0, 20), 8, async (item) => {
    try {
      const imdbId = await getImdbId(type, item.id);
      if (!imdbId) return null;

      const name = item.title || item.name || item.original_title || item.original_name;
      const date = item.release_date || item.first_air_date || '';
      const poster = item.poster_path
        ? `https://image.tmdb.org/t/p/w500${item.poster_path}`
        : undefined;
      const background = item.backdrop_path
        ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}`
        : undefined;

      return {
        id: imdbId,
        type,
        name,
        poster,
        posterShape: 'poster',
        background,
        description: item.overview || undefined,
        releaseInfo: date ? date.slice(0, 4) : undefined,
        imdbRating: item.vote_average ? Number(item.vote_average).toFixed(1) : undefined
      };
    } catch {
      return null;
    }
  });

  return mapped.filter(Boolean);
}

const manifest = {
  id: 'org.micatalogo.espanol',
  version: '1.0.1',
  name: 'Catálogo Español',
  description: 'Joyas ocultas, series cerradas, cine en español y media queer/sáfica para Stremio',
  resources: ['catalog'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  catalogs: [
    {
      type: 'movie',
      id: 'joyas-peliculas',
      name: 'Joyas Ocultas (Cine)',
      extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
    },
    {
      type: 'series',
      id: 'series-cerradas',
      name: 'Series Cerradas',
      extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
    },
    {
      type: 'movie',
      id: 'cine-espanol',
      name: 'Cine en Español',
      extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
    },
    {
      type: 'series',
      id: 'series-espanol',
      name: 'Series en Español',
      extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
    },
    {
      type: 'movie',
      id: 'peliculas-cortas',
      name: 'Películas < 100 min',
      extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
    },
    {
      type: 'movie',
      id: 'sci-fi-terror',
      name: 'Sci-Fi y Terror',
      extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
    },
    {
      type: 'movie',
      id: 'media-queer',
      name: 'Media Queer / Sáficas',
      extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
    }
  ]
};

const builder = new addonBuilder(manifest);

builder.defineCatalogHandler(async ({ type, id, extra }) => {
  try {
    const page = extra && extra.skip ? Math.floor(Number(extra.skip) / 20) + 1 : 1;

    // Si el usuario busca dentro del catálogo
    if (extra && extra.search) {
      const endpoint = type === 'movie' ? '/search/movie' : '/search/tv';
      const data = await tmdb(endpoint, {
        query: extra.search,
        page,
        include_adult: false
      });
      return { metas: await toMetas(data.results || [], type), cacheMaxAge: 3600 };
    }

    let data;

    if (id === 'joyas-peliculas') {
      data = await tmdb('/discover/movie', {
        sort_by: 'vote_average.desc',
        'vote_count.gte': 400,
        'vote_average.gte': 7.3,
        'with_runtime.gte': 80,
        include_adult: false,
        page
      });
    } else if (id === 'series-cerradas') {
      data = await tmdb('/discover/tv', {
        sort_by: 'vote_average.desc',
        'vote_count.gte': 300,
        'vote_average.gte': 7.5,
        with_status: 3,
        include_adult: false,
        page
      });
    } else if (id === 'cine-espanol') {
      data = await tmdb('/discover/movie', {
        with_original_language: 'es',
        sort_by: 'popularity.desc',
        'vote_count.gte': 80,
        'vote_average.gte': 6.2,
        include_adult: false,
        page
      });
    } else if (id === 'series-espanol') {
      data = await tmdb('/discover/tv', {
        with_original_language: 'es',
        sort_by: 'popularity.desc',
        'vote_count.gte': 40,
        'vote_average.gte': 6.2,
        include_adult: false,
        page
      });
    } else if (id === 'peliculas-cortas') {
      data = await tmdb('/discover/movie', {
        sort_by: 'vote_average.desc',
        'vote_count.gte': 300,
        'vote_average.gte': 7.0,
        'with_runtime.lte': 100,
        include_adult: false,
        page
      });
    } else if (id === 'sci-fi-terror') {
      data = await tmdb('/discover/movie', {
        with_genres: '878|27',
        sort_by: 'vote_average.desc',
        'vote_count.gte': 250,
        'vote_average.gte': 6.8,
        include_adult: false,
        page
      });
    } else if (id === 'media-queer') {
      data = await tmdb('/discover/movie', {
        with_keywords: '9833|34215|158718',
        sort_by: 'vote_average.desc',
        'vote_count.gte': 50,
        'vote_average.gte': 6.0,
        include_adult: false,
        page
      });
    } else {
      return { metas: [] };
    }

    return { metas: await toMetas(data.results || [], type), cacheMaxAge: 3600 };
  } catch (err) {
    console.error(err);
    return { metas: [] };
  }
});

serveHTTP(builder.getInterface(), {
  port: process.env.PORT || 7000
});

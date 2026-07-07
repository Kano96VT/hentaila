// ============================================================
//  HentaiLA Stremio Add-on  |  server.js (Direct Playback)
//  OPTIMIZADO PARA REPRODUCCIÓN INTERNA DIRECTA EN STREMIO
// ============================================================

const express = require("express");
const { addonBuilder, getRouter } = require("stremio-addon-sdk");
const axios = require("axios");
const cheerio = require("cheerio");
const os = require("os");

const PORT = process.env.PORT || 3000;
const BASE_URL = "https://hentaila.com";
const CDN_URL = "https://cdn.hentaila.com";

// Host de fallback inicial (se actualiza automáticamente con cada request)
const isCloud = !!process.env.K_SERVICE || !!process.env.RAILWAY_STATIC_URL || (process.env.NODE_ENV === "production");
let lastKnownHost = isCloud 
    ? "https://ais-dev-wrcqsa4m7yggm343jvlw3c-550658005807.us-east1.run.app" 
    : `http://localhost:${PORT}`;

function getLocalIp() {
    try {
        const interfaces = os.networkInterfaces();
        for (const devName in interfaces) {
            const iface = interfaces[devName];
            for (let i = 0; i < iface.length; i++) {
                const alias = iface[i];
                if (alias.family === "IPv4" && alias.address !== "127.0.0.1" && !alias.internal) {
                    return alias.address;
                }
            }
        }
    } catch (e) {
        console.error("Error detecting local IP:", e.message);
    }
    return "127.0.0.1";
}

async function fetchPage(url, extraHeaders = {}, customTimeout = 20000) {
    const resp = await axios.get(url, {
        headers: { 
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            ...extraHeaders
        },
        timeout: customTimeout
    });
    return resp.data;
}

function slugify(text) {
    return text
        .toString()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // quita acentos
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

// ---- Unpacker de Packer Dean Edwards ----
function unpackPacker(packed) {
    if (!packed) return "";
    try {
        const regex = /eval\(function\(p,a,c,k,e,.+?split\('\|'\)\)\)/s;
        const match = packed.match(regex);
        if (!match) return packed;

        const argRegex = /\}\s*\('(.*?)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'(.*?)'\.split\('\|'\)/s;
        const argsMatch = packed.match(argRegex);
        if (!argsMatch) return packed;

        let [_, p, a, c, k] = argsMatch;
        a = parseInt(a, 10);
        c = parseInt(c, 10);
        k = k.split("|");

        const e = function(c) {
            return (c < a ? "" : e(parseInt(c / a, 10))) + ((c = c % a) > 35 ? String.fromCharCode(c + 29) : c.toString(36));
        };

        let d = {};
        for (let i = 0; i < k.length; i++) {
            if (k[i]) {
                const key = e(i);
                d[key] = k[i];
            }
        }

        let decrypted = p.replace(/\b[0-9a-zA-Z_]+\b/g, (token) => {
            return d[token] !== undefined ? d[token] : token;
        });

        return decrypted;
    } catch (err) {
        console.error("Error in unpackPacker:", err);
    }
    return packed;
}

// ---- Custom Video Resolvers (Direct Links Extractor) ----

async function resolveYourUpload(embedUrl) {
    try {
        const id = embedUrl.split("/").pop();
        const url = `https://www.yourupload.com/embed/${id}`;
        const html = await fetchPage(url, { "Referer": BASE_URL }, 8000);
        
        const $ = cheerio.load(html);
        let videoSrc = $("video").attr("src") || $("source").attr("src");
        
        if (!videoSrc) {
            const match = html.match(/(?:file|src)\s*:\s*["']([^"']+\.mp4(?:\?[^"']+)?)["']/i);
            if (match) videoSrc = match[1];
        }
        
        if (videoSrc) {
            if (videoSrc.startsWith("//")) videoSrc = "https:" + videoSrc;
            else if (videoSrc.startsWith("/")) videoSrc = "https://www.yourupload.com" + videoSrc;
            return videoSrc;
        }
    } catch (e) {
        console.error("[Resolver] Error YourUpload:", e.message);
    }
    return null;
}

async function resolveMP4Upload(embedUrl) {
    try {
        const id = embedUrl.split("-").pop().replace(".html", "");
        const url = `https://www.mp4upload.com/embed-${id}.html`;
        const html = await fetchPage(url, { "Referer": BASE_URL }, 8000);
        
        let mp4Match = html.match(/(?:file|src)\s*:\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i);
        if (mp4Match) return mp4Match[1];
        
        const scriptPacker = html.match(/eval\(function\(p,a,c,k,e,d\).+?split\('\|'\)\)\)/g);
        if (scriptPacker) {
            for (const packed of scriptPacker) {
                const unpacked = unpackPacker(packed);
                mp4Match = unpacked.match(/(?:player\.src|src|file)\s*\(?\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i);
                if (mp4Match) return mp4Match[1];
                
                const genericMatch = unpacked.match(/"(https?:\/\/[^"]+\.mp4[^"]*)"/i) || unpacked.match(/'(https?:\/\/[^']+\.mp4[^']*)'/i);
                if (genericMatch) return genericMatch[1];
            }
        }
    } catch (e) {
        console.error("[Resolver] Error MP4Upload:", e.message);
    }
    return null;
}

async function resolveStreamWish(embedUrl) {
    try {
        const html = await fetchPage(embedUrl, { "Referer": BASE_URL }, 8000);
        
        let m3u8Match = html.match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
        if (m3u8Match) return m3u8Match[1];
        
        const scriptPacker = html.match(/eval\(function\(p,a,c,k,e,d\).+?split\('\|'\)\)\)/g);
        if (scriptPacker) {
            for (const packed of scriptPacker) {
                const unpacked = unpackPacker(packed);
                m3u8Match = unpacked.match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
                if (m3u8Match) return m3u8Match[1];
                
                const genericMatch = unpacked.match(/"(https?:\/\/[^"]+\.m3u8[^"]*)"/i) || unpacked.match(/'(https?:\/\/[^']+\.m3u8[^']*)'/i);
                if (genericMatch) return genericMatch[1];
            }
        }
    } catch (e) {
        console.error("[Resolver] Error StreamWish:", e.message);
    }
    return null;
}

async function resolveVoe(embedUrl) {
    try {
        const html = await fetchPage(embedUrl, { "Referer": BASE_URL }, 8000);
        const hlsMatch = html.match(/'hls':\s*'([^']+)'/) || html.match(/"hls":\s*"([^"]+)"/);
        if (hlsMatch) {
            const val = hlsMatch[1];
            if (val.startsWith("http")) {
                return val;
              } else {
                const dec = Buffer.from(val, "base64").toString("utf-8");
                if (dec.startsWith("http")) return dec;
            }
        }
        const mp4Match = html.match(/'video_url':\s*'([^']+)'/) || html.match(/"video_url":\s*"([^"]+)"/);
        if (mp4Match) {
            const val = mp4Match[1];
            if (val.startsWith("http")) return val;
            const dec = Buffer.from(val, "base64").toString("utf-8");
            if (dec.startsWith("http")) return dec;
        }
    } catch (e) {
        console.error("[Resolver] Error Voe:", e.message);
    }
    return null;
}

// Géneros disponibles en hentaila.com
const GENEROS = [
    "3D", "Ahegao", "Anal", "Casadas", "Chikan", "Ecchi", "Enfermeras",
    "Escolares", "Futanari", "Gore", "Hardcore", "Harem", "Incesto",
    "Juegos Sexuales", "Suspenso", "Milfs", "Maids", "Netorare",
    "Ninfomania", "Ninjas", "Orgias", "Romance", "Shota", "Softcore", "Succubus",
    "Teacher", "Tentaculos", "Tetonas", "Vanilla", "Violacion", "Virgenes",
    "Yaoi", "Yuri", "Bondage", "Elfas", "Petit", "Threesome", "Paizuri",
    "Gal", "Oyakodon"
];

// Años para el filtro
const ANIO_ACTUAL = new Date().getFullYear();
const ANIOS = [];
for (let y = ANIO_ACTUAL; y >= 2000; y--) {
    ANIOS.push(String(y));
}

const manifest = {
    id: "org.hentaila.stremio.cast",
    version: "4.6.0",
    name: "HentaiLA",
    description: "Reproducción directa dentro de Stremio sin ventanas externas.",
    logo: `${CDN_URL}/covers/1203.jpg`,
    resources: ["catalog", "meta", "stream"],
    types: ["series", "movie"],
    idPrefixes: ["hentaila:"],
    catalogs: [
        {
            type: "series",
            id: "hentaila-catalogo",
            name: "📚 HentaiLA – Catálogo completo",
            extra: [
                { name: "skip", isRequired: false },
                { name: "genre", isRequired: false, options: GENEROS },
                { name: "year", isRequired: false, options: ANIOS },
                { name: "search", isRequired: false },
            ],
        },
        {
            type: "series",
            id: "hentaila-recientes",
            name: "🆕 HentaiLA – Últimos agregados",
        },
        {
            type: "movie",
            id: "hentaila-episodios",
            name: "🎬 HentaiLA – Últimos episodios",
        },
    ],
};

const builder = new addonBuilder(manifest);

// ---- Parser reutilizable para tarjetas tipo "Portada de X" ----
function parseCoverCards($, scopeSelector) {
    const metas = [];
    const vistos = new Set();

    $(scopeSelector).each((_, el) => {
        const img = $(el);
        const article = img.closest("article");
        const alt = img.attr("alt") || "";
        const title = alt.replace(/^Portada de\s*/i, "").trim();
        if (!title) return;

        const src = img.attr("src") || "";
        const poster = src.startsWith("http") ? src : `${CDN_URL}${src}`;

        const link = article.find('a[href^="/media/"]').first().attr("href") || "";
        const slug = link.replace(/^\/media\//, "").split("/")[0].trim();
        if (!slug || vistos.has(slug)) return;
        vistos.add(slug);

        metas.push({
            id: `hentaila:${slug}`,
            type: "series",
            name: title,
            poster,
            posterShape: "poster",
            background: poster,
        });
    });

    return metas;
}

async function fetchRecientes() {
    const html = await fetchPage(`${BASE_URL}/hub`);
    const $ = cheerio.load(html);
    return parseCoverCards($, 'img.aspect-poster[alt^="Portada de"]');
}

async function fetchEpisodiosRecientes() {
    const html = await fetchPage(`${BASE_URL}/hub`);
    const $ = cheerio.load(html);
    const metas = [];
    const vistos = new Set();

    $('img.aspect-video[alt="backdrop"]').each((_, el) => {
        const img = $(el);
        const article = img.closest("article");
        const src = img.attr("src") || "";
        const thumb = src.startsWith("http") ? src : `${CDN_URL}${src}`;

        const link = article.find('a[href^="/media/"]').first().attr("href") || "";
        const partes = link.replace(/^\/media\//, "").split("/");
        const slug = (partes[0] || "").trim();
        const epNum = parseInt(partes[1], 10);
        if (!slug || isNaN(epNum)) return;

        const clave = `${slug}:${epNum}`;
        if (vistos.has(clave)) return;
        vistos.add(clave);

        const titulo = article.find("header div").first().text().trim() || slug;

        metas.push({
            id: `hentaila:${slug}:${epNum}`,
            type: "movie",
            name: `${titulo} – Ep. ${epNum}`,
            poster: thumb,
            posterShape: "landscape",
            background: thumb,
        });
    });

    return metas;
}

builder.defineCatalogHandler(async ({ id, extra }) => {
    try {
        if (id === "hentaila-recientes") {
            const metas = await fetchRecientes();
            return { metas };
        }

        if (id === "hentaila-episodios") {
            const metas = await fetchEpisodiosRecientes();
            return { metas };
        }

        const skip = parseInt(extra.skip || "0", 10);
        const page = Math.floor(skip / 20) + 1;
        let url = `${BASE_URL}/catalogo?page=${page}`;
        if (extra.genre) {
            url += `&genre=${slugify(extra.genre)}`;
        }
        if (extra.year) {
            url += `&minYear=${extra.year}&maxYear=${extra.year}`;
        }
        if (extra.search) {
            url += `&search=${encodeURIComponent(extra.search)}`;
        }

        const html = await fetchPage(url);
        const $ = cheerio.load(html);
        const metas = [];
        const vistos = new Set();

        $('img[alt^="Portada de"]').each((_, el) => {
            const img = $(el);
            const alt = img.attr("alt") || "";
            const src = img.attr("src") || "";
            const title = alt.replace(/^Portada de\s*/i, "").trim();
            if (!title) return;

            const poster = src.startsWith("http") ? src : `${CDN_URL}${src}`;
            let slug = "";

            $('a[href^="/media/"]').each((_, a) => {
                const href = $(a).attr("href") || "";
                const candidate = href.replace(/^\/media\//, "").split("/")[0].trim();
                if (candidate && !vistos.has(candidate)) {
                    slug = candidate;
                    return false;
                }
            });

            if (!slug || vistos.has(slug)) return;
            vistos.add(slug);

            metas.push({
                id: `hentaila:${slug}`,
                type: "series",
                name: title,
                poster,
                posterShape: "poster",
                background: poster,
            });
        });

        return { metas };
    } catch (err) {
        console.error("[CATALOG] Error:", err.message);
        return { metas: [] };
    }
});

builder.defineMetaHandler(async ({ id, type }) => {
    try {
        const sinPrefijo = id.replace("hentaila:", "");
        const partesId = sinPrefijo.split(":");
        const slug = partesId[0];

        if (type === "movie" && partesId[1]) {
            const epNum = partesId[1];
            let titulo = slug;
            let poster = `${CDN_URL}/covers/${slug}.jpg`;
            try {
                const html = await fetchPage(`${BASE_URL}/media/${slug}`);
                const $ = cheerio.load(html);
                titulo = $("h1").first().text().trim() || slug;
                poster = $('meta[property="og:image"]').attr("content") || poster;
            } catch (e) {}

            return {
                meta: {
                    id,
                    type: "movie",
                    name: `${titulo} – Episodio ${epNum}`,
                    poster,
                    background: poster,
                }
            };
        }

        const html = await fetchPage(`${BASE_URL}/media/${slug}`);
        const $ = cheerio.load(html);

        const title = $("h1").first().text().trim() || slug;
        const poster = $('meta[property="og:image"]').attr("content") || `${CDN_URL}/covers/${slug}.jpg`;

        const videos = [];
        const epSet = new Set();
        $(`a[href^="/media/${slug}/"]`).each((_, el) => {
            const parts = ($(el).attr("href") || "").split("/");
            const epNum = parseInt(parts[parts.length - 1], 10);
            if (isNaN(epNum) || epSet.has(epNum)) return;
            epSet.add(epNum);
            videos.push({
                id: `${id}:${epNum}`,
                title: `Episodio ${epNum}`,
                season: 1,
                episode: epNum,
                released: new Date().toISOString(),
            });
        });
        videos.sort((a, b) => a.episode - b.episode);

        return { meta: { id, type: "series", name: title, poster, videos } };
    } catch (err) {
        console.error("[META] Error:", err.message);
        return { meta: {} };
    }
});

builder.defineStreamHandler(async ({ id }) => {
    try {
        const partes = id.split(":");
        const slug = partes[1];
        const epNum = partes[2] || "1";

        const html = await fetchPage(`${BASE_URL}/media/${slug}/${epNum}`);

        const embedsMatch = html.match(/SUB\s*:\s*(\[(?:\{[^}]+\},?\s*)+\])/s);
        let servidores = [];

        if (embedsMatch) {
            try {
                const limpio = embedsMatch[1].replace(/void 0/g, "null");
                const jsonStr = limpio.replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":');
                servidores = JSON.parse(jsonStr);
            } catch (e) {}
        }

        const streams = [];

        // Orden de prioridad para reproducción directa
        const orden = ["Voe", "StreamWish", "VidHide", "YourUpload", "MP4Upload", "VIP"];
        servidores.sort((a, b) => {
            const ia = orden.indexOf(a.server);
            const ib = orden.indexOf(b.server);
            return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        });

        // Resolver todos los servidores en paralelo para máxima velocidad
        const promesas = servidores.map(async ({ server, url }) => {
            if (!url || server === "Mega") return null;

            try {
                let videoUrl = null;
                let useProxy = false;
                let referer = "";

                if (server === "YourUpload") {
                    videoUrl = await resolveYourUpload(url);
                    if (videoUrl) {
                        useProxy = true;
                        referer = "https://www.yourupload.com/";
                    }
                } else if (server === "MP4Upload") {
                    videoUrl = await resolveMP4Upload(url);
                    if (videoUrl) {
                        useProxy = true;
                        referer = "https://www.mp4upload.com/";
                    }
                } else if (server === "StreamWish" || server === "VidHide") {
                    videoUrl = await resolveStreamWish(url);
                } else if (server === "Voe") {
                    videoUrl = await resolveVoe(url);
                }

                if (videoUrl) {
                    let finalUrl = videoUrl;
                    if (useProxy) {
                        finalUrl = `${lastKnownHost}/video-proxy?url=${encodeURIComponent(videoUrl)}&referer=${encodeURIComponent(referer)}`;
                    }

                    return {
                        name: `🎬 ${server} (Directo)`,
                        title: `Episodio ${epNum} - Reproducción en Stremio`,
                        url: finalUrl,
                        behaviorHints: {
                            notWebReady: false,
                            requestHeaders: referer ? { "Referer": referer, "User-Agent": "Mozilla/5.0" } : undefined
                        }
                    };
                }
            } catch (e) {
                console.error(`[StreamHandler] Error resolviendo ${server}:`, e.message);
            }
            return null;
        });

        const resultados = await Promise.all(promesas);

        // Añadir streams resueltos (filtrando los nulos) manteniendo el orden de prioridad
        for (const stream of resultados) {
            if (stream) {
                streams.push(stream);
            }
        }

        if (streams.length === 0) {
            streams.push({
                name: "🌐 Ver en HentaiLA",
                title: `Episodio ${epNum}`,
                externalUrl: `${BASE_URL}/media/${slug}/${epNum}`,
            });
        }

        return { streams };
    } catch (err) {
        console.error("[STREAM] Error:", err.message);
        return { streams: [] };
    }
});

// ---- Configuración de Express para unificar Stremio y el Proxy de Video ----

const app = express();

// Middleware para capturar dinámicamente el host público donde corre la app
app.use((req, res, next) => {
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const host = req.get("host");
    lastKnownHost = `${proto}://${host}`;
    next();
});

// Endpoint de Streaming Proxy con soporte completo de Seeking/Range headers
app.get("/video-proxy", async (req, res) => {
    const targetUrl = req.query.url;
    if (!targetUrl) return res.status(400).send("Falta el parámetro url.");

    const referer = req.query.referer || "";
    const headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    };

    if (referer) {
        headers["Referer"] = referer;
    }

    if (req.headers.range) {
        headers["Range"] = req.headers.range;
    }

    try {
        const response = await axios({
            method: "get",
            url: targetUrl,
            headers: headers,
            responseType: "stream",
            timeout: 45000,
            validateStatus: false
        });

        // Copiar los headers clave para reproducción óptima y seeking en Stremio
        if (response.headers["content-type"]) res.setHeader("content-type", response.headers["content-type"]);
        if (response.headers["content-length"]) res.setHeader("content-length", response.headers["content-length"]);
        if (response.headers["content-range"]) res.setHeader("content-range", response.headers["content-range"]);
        if (response.headers["accept-ranges"]) res.setHeader("accept-ranges", response.headers["accept-ranges"]);

        res.status(response.status);
        response.data.pipe(res);
    } catch (err) {
        console.error("[Proxy] Error fluyendo video:", err.message);
        if (!res.headersSent) {
            res.status(500).send("Error de proxy: " + err.message);
        }
    }
});

// Montamos el router del SDK de Stremio en la raíz
const addonRouter = getRouter(builder.getInterface());
app.use("/", addonRouter);

app.listen(PORT, () => {
    const localIp = getLocalIp();
    
    console.log(`
====================================================================
         🎌  HentaiLA Stremio Add-on (Direct Play)  🎌
====================================================================`);

    if (isCloud) {
        console.log(`
  🔗 URL DE MANIFEST (Online):
     ${lastKnownHost}/manifest.json
        `);
    } else {
        console.log(`
  🔗 URL DE MANIFEST (Misma PC):
     http://localhost:${PORT}/manifest.json

  📺 PARA TU SMART TV / CELULAR (Mismo Wi-Fi):
     http://${localIp}:${PORT}/manifest.json
        `);
    }

    console.log(`
  🚀 REPRODUCCIÓN DIRECTA:
     - Voe y StreamWish/VidHide reproducen nativamente en Stremio
     - YourUpload y MP4Upload fluyen a través de Proxy con Range
====================================================================
    `);
});

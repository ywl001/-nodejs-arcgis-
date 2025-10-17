// =========================================================================================
//                                统一服务器配置 (Express)
// =========================================================================================
const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors'); 
const xml2js = require('xml2js'); // 用于栅格切片 XML 解析 (npm install xml2js)

const app = express();
const PORT = 3000; // 统一使用端口 3000

// 根目录：tileServer
const TILE_SERVER_ROOT = __dirname; 

// 1. 栅格切片服务的根目录
// 路径: tileServer/image_tile/{mapName}/...
const RASTER_TILE_ROOT_DIR = path.join(TILE_SERVER_ROOT, 'image_tiles'); 

// 2. 矢量切片服务的根目录
// 路径: tileServer/vector_tile/{package}/...
const VECTOR_TILE_ROOT_DIR_NAME = 'vector_tiles'; // 用于 URL 路径
const VECTOR_TILE_ROOT_PATH = path.join(TILE_SERVER_ROOT, VECTOR_TILE_ROOT_DIR_NAME);


// =========================================================================================
//                                   CORS 配置 (统一)
// =========================================================================================
app.use(cors()); 


// =========================================================================================
//                           1. ArcGIS 栅格切片服务 (路由: /image_tile/...)
// =========================================================================================

const parser = new xml2js.Parser({ explicitArray: false, attrkey: "attr" });

// --- 辅助函数：从 XML 转换为 ArcGIS TileInfo JSON (请确保您完整的函数粘贴在这里) ---

/**
 * 读取并解析 conf.xml，转换为 ArcGIS JS 可识别的 TileInfo 格式。
 * @param {string} mapName 缓存文件夹名
 * @returns {Promise<object>} 包含 tileInfo 和 tileFormat 的对象
 */
async function getTileInfoFromXml(mapName) {
    // 路径修正：从 RASTER_TILE_ROOT_DIR 开始找
    const confPath = path.join(RASTER_TILE_ROOT_DIR, mapName, 'conf.xml');

    if (!fs.existsSync(confPath)) {
        throw new Error(`conf.xml not found for map: ${mapName} at ${confPath}`);
    }

    const xml = fs.readFileSync(confPath, 'utf8');
    const result = await parser.parseStringPromise(xml);
    
    // 提取关键数据
    const tileCacheInfo = result.CacheInfo.TileCacheInfo;
    const tileImageInfo = result.CacheInfo.TileImageInfo;

    // 转换 LODInfos 数组
    const lods = tileCacheInfo.LODInfos.LODInfo.map(lod => ({
        level: parseInt(lod.LevelID),
        resolution: parseFloat(lod.Resolution),
        scale: parseFloat(lod.Scale)
    }));

    // 构建 ArcGIS JS/REST API 兼容的 TileInfo 对象
    const tileInfo = {
        spatialReference: {
            wkid: parseInt(tileCacheInfo.SpatialReference.WKID),
            latestWkid: parseInt(tileCacheInfo.SpatialReference.LatestWKID),
            wkt: tileCacheInfo.SpatialReference.WKT
        },
        rows: parseInt(tileCacheInfo.TileRows),
        cols: parseInt(tileCacheInfo.TileCols),
        dpi: parseInt(tileCacheInfo.DPI),
        origin: {
            x: parseFloat(tileCacheInfo.TileOrigin.X),
            y: parseFloat(tileCacheInfo.TileOrigin.Y)
        },
        lods: lods
    };

    const tileFormat = tileImageInfo.CacheTileFormat;
    
    return {
        tileInfo: tileInfo,
        tileFormat: tileFormat.toLowerCase().includes('png') ? 'png' : 'jpg'
    };
}


/**
 * 构建 ArcGIS Server 风格的服务描述 JSON
 */
function buildServiceDescription(mapName, tileInfo, tileFormat) {
    const imageFormat = tileFormat === 'png' ? "PNG24" : "JPEG";
    const supportedFormats = tileFormat === 'png' ? "PNG24,PNG,GIF" : "JPG,PNG24,PNG,GIF";
    // 修正 URL 模板以使用新的根路径 image_tile
    const tileUrlTemplate = `${mapName}/MapServer/tile/{level}/{row}/{col}`; 

    return {
        "currentVersion": 11.4,
        "serviceDescription": `Dynamically loaded image tile cache: ${mapName}`,
        "mapName": "Layers",
        "capabilities": "Map,Tiles",
        "supportedImageFormatTypes": supportedFormats,
        "tileInfo": tileInfo, 
        "exportTilesAllowed": false,
        "maxExportTilesCount": 100000,
        "singleFusedMapCache": true, 
        "tileFormat": imageFormat,
        "fullExtent": { "xmin": -180, "ymin": -90, "xmax": 180, "ymax": 90, "spatialReference": { "wkid": 4326 } },
        "tileUrlTemplates": [tileUrlTemplate], 
    };
}


// 路由 A: 模拟 REST API 服务描述 (根路径)
// 访问路径: /image_tile/{mapName}/MapServer
app.get(`/${path.basename(RASTER_TILE_ROOT_DIR)}/:mapName/MapServer`, async (req, res) => {
    const { mapName } = req.params;
    
    try {
        const { tileInfo, tileFormat } = await getTileInfoFromXml(mapName);
        const serviceDescription = buildServiceDescription(mapName, tileInfo, tileFormat);
        res.json(serviceDescription);
    } catch (error) {
        console.error(`Error processing MapServer request for ${mapName}:`, error.message);
        res.status(404).json({ error: "Service configuration not found or invalid." });
    }
});

// 路由 B: 实际栅格切片文件请求
// 访问路径: /image_tile/{mapName}/MapServer/tile/:z/:y/:x
app.get(`/${path.basename(RASTER_TILE_ROOT_DIR)}/:mapName/MapServer/tile/:z/:y/:x`, (req, res) => {
    const { mapName, z, y, x } = req.params;

    // 1. Z/Y/X 转换
    const L_dir = 'L' + parseInt(z).toString().padStart(2, '0');
    const R_dir = 'R' + parseInt(y).toString(16).toLowerCase().padStart(8, '0');
    const C_file = 'C' + parseInt(x).toString(16).toLowerCase().padStart(8, '0');

    // 2. 尝试常见的文件扩展名
    const extensions = ['.jpg', '.jpeg', '.png', '.gif'];
    let found = false;
    
    for (const ext of extensions) {
        const tilePath = path.join(
            RASTER_TILE_ROOT_DIR, // 从 image_tile 目录开始
            mapName,
            '_alllayers',
            L_dir,
            R_dir,
            `${C_file}${ext}`
        );

        if (fs.existsSync(tilePath)) {
            res.sendFile(tilePath);
            found = true;
            break;
        }
    }

    if (!found) {
        res.status(404).send('Raster Tile not found');
    }
});


// =========================================================================================
//                           2. 矢量切片服务 (路由: /vector_tile/...)
// =========================================================================================

// 辅助：安全地发送 JSON 文件
function sendJsonFile(res, filePath) {
    if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', 'application/json'); 
        return res.sendFile(filePath);
    }
    res.status(404).send(`Not found: ${filePath}`);
}


// 路由 C: 处理 ArcGIS 风格的 VTPK 请求：e.g. GET /vector_tile/mengjin/p12?f=json
app.get(`/${VECTOR_TILE_ROOT_DIR_NAME}/:package/p12`, (req, res) => {
    if (req.query && req.query.f === 'json') {
        const rootJson = path.join(VECTOR_TILE_ROOT_PATH, req.params.package, 'p12', 'root.json');
        return sendJsonFile(res, rootJson);
    }

    // 处理 VTPK 服务根目录请求，防止 404
    if (!req.path.endsWith('/')) {
        const q = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
        return res.redirect(301, req.originalUrl.replace(/\/?$/, '/') + q);
    }

    res.status(204).end(); 
});

// 路由 D: 处理 tilemap 请求：e.g. GET /vector_tile/mengjin/p12/tilemap
app.get(`/${VECTOR_TILE_ROOT_DIR_NAME}/:package/p12/tilemap`, (req, res) => {
    const tilemapJson = path.join(VECTOR_TILE_ROOT_PATH, req.params.package, 'p12', 'tilemap', 'root.json');
    return sendJsonFile(res, tilemapJson);
});


// 路由 E: 静态文件托管（用于托管 .pbf 文件）
app.use(
    `/${VECTOR_TILE_ROOT_DIR_NAME}`,
    express.static(VECTOR_TILE_ROOT_PATH, {
        setHeaders: (res, filePath) => {
            // 确保 .pbf 文件 MIME 类型正确
            if (filePath.endsWith('.pbf')) {
                res.setHeader('Content-Type', 'application/x-protobuf');
            }
        },
    })
);


// =========================================================================================
//                                     启动服务器
// =========================================================================================
app.listen(PORT, () => {
    console.log(`统一切片服务已启动在端口: ${PORT}`);
    console.log(`栅格切片 (ArcGIS REST 风格): http://localhost:${PORT}/${path.basename(RASTER_TILE_ROOT_DIR)}/{mapName}/MapServer`);
    console.log(`矢量切片 (VTPK 风格): http://localhost:${PORT}/${VECTOR_TILE_ROOT_DIR_NAME}/{package}/p12/`);
});

把server.js和package.json放置到切片的根目录。例如tileserver,下面两个子目录，image_tiles,vector_tiles,这两个目录放置arcgis的切片和矢量切片。格式必须是松散的格式。cmd该目录,npm i,然后node server.js

服务路径
    console.log(`栅格切片 (ArcGIS REST 风格): http://localhost:${PORT}/${path.basename(RASTER_TILE_ROOT_DIR)}/{mapName}/MapServer`);
    console.log(`矢量切片 (VTPK 风格): http://localhost:${PORT}/${VECTOR_TILE_ROOT_DIR_NAME}/{package}/p12/`);
这样无arcgis server也可以访问切片和矢量切片了
发布后，可以用test.html测试，请替换自己的服务路径

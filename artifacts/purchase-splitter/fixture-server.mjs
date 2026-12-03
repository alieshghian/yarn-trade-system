import {createServer} from '../../frontend/node_modules/vite/dist/node/index.js'
import react from '../../frontend/node_modules/@vitejs/plugin-react/dist/index.js'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../../frontend/',import.meta.url))
const port=47352
const server=await createServer({root,configFile:false,cacheDir:root+'/.vite-approved',plugins:[react()],optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime']},server:{host:'127.0.0.1',port,strictPort:true,watch:null}})
await server.listen();console.log('Fixture browser site',port)

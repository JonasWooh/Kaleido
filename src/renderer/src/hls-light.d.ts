// The UMD light build of hls.js (see `loadHls` in LivePlayer.tsx) has the same API as the package's main entry.
declare module 'hls.js/dist/hls.light.min.js' {
  import Hls from 'hls.js'
  export default Hls
}

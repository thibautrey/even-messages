/// <reference types="vite/client" />

declare module '*.module.css' {
  const classes: { [key: string]: string }
  export default classes
}

declare module '*.module.scss' {
  const classes: { [key: string]: string }
  export default classes
}

declare module '*.css' {
  const content: string
  export default content
}

declare module '*.wasm?url' {
  const url: string
  export default url
}

declare module '*.mjs?url' {
  const url: string
  export default url
}

declare module 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url' {
  const url: string
  export default url
}

declare module 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url' {
  const url: string
  export default url
}

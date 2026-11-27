/** @jsxRuntime classic */
/** @jsx React.createElement */
import * as React from '../../../node_modules/react/index.js'
import { createRoot } from '../../../node_modules/react-dom/client.js'
import { createPortal } from '../../../node_modules/react-dom/index.js'
import { useState } from '../../../node_modules/react/index.js'

function Child() {
  const [clicks, setClicks] = useState(0), [text, setText] = useState('')
  window.__state = { clicks, text }
  return <div>
    <button id="b" style={{ position: 'fixed', left: 10, top: 10, width: 120, height: 40 }} onClick={() => setClicks(n => n + 1)}>clicks {clicks}</button>
    <input id="i" style={{ position: 'fixed', left: 10, top: 70, width: 200, height: 30 }} value={text} onChange={e => setText(e.target.value)} />
  </div>
}
function App({ child }) { return <div>main{createPortal(<Child />, child.document.body)}</div> }
window.mount = () => {
  const child = window.open('', 'portal', 'width=320,height=200')
  child.document.body.style.margin = '0'
  createRoot(document.getElementById('root')).render(<App child={child} />)
  return true
}


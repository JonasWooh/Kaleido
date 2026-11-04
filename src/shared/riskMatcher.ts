/** Aho-Corasick: compile once, scan the input once; failure outputs are linked rather than duplicated. */
export class RiskMatcher {
  private nodes: { edges: Map<number, number>; fail: number; output: number; length: number }[] = [{ edges: new Map(), fail: 0, output: 0, length: 0 }]
  constructor(terms: Iterable<string>) {
    for (const term of terms) {
      let at = 0
      // UTF-16 offsets match String.slice and the normalization span map.
      for (let i = 0; i < term.length; i++) {
        const code = term.charCodeAt(i)
        let next = this.nodes[at].edges.get(code)
        if (next === undefined) { next = this.nodes.length; this.nodes[at].edges.set(code, next); this.nodes.push({ edges: new Map(), fail: 0, output: 0, length: 0 }) }
        at = next
      }
      this.nodes[at].length = term.length
    }
    const queue = [...this.nodes[0].edges.values()]
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i]
      for (const [code, next] of this.nodes[at].edges) {
        let fail = this.nodes[at].fail
        while (fail && !this.nodes[fail].edges.has(code)) fail = this.nodes[fail].fail
        this.nodes[next].fail = this.nodes[fail].edges.get(code) ?? 0
        const target = this.nodes[next].fail
        this.nodes[next].output = this.nodes[target].length ? target : this.nodes[target].output
        queue.push(next)
      }
    }
  }
  /** Longest accepted match ending at each position is enough to preserve the union of masked spans. */
  spans(text: string, accept: (start: number, end: number) => boolean = () => true): [number, number][] {
    const spans: [number, number][] = []
    let at = 0
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      while (at && !this.nodes[at].edges.has(code)) at = this.nodes[at].fail
      at = this.nodes[at].edges.get(code) ?? 0
      for (let out = this.nodes[at].length ? at : this.nodes[at].output; out; out = this.nodes[out].output) {
        const start = i + 1 - this.nodes[out].length
        if (accept(start, i + 1)) { spans.push([start, i + 1]); break }
      }
    }
    return spans
  }
}

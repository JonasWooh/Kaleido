// Only long UI timers are virtual: cooldown, echo and feedback expiry. Animation timers stay real.
// Installed for the composer scenario only, after its fresh renderer has mounted.
module.exports = async ui => {
  await ui.evaluate(`(()=>{
    const DateBefore=Date,timeoutBefore=setTimeout,clearBefore=clearTimeout;
    let now=Date.now(),id=-1;const tasks=new Map();
    class TestDate extends DateBefore {constructor(...args){super(...(args.length?args:[now]))}static now(){return now}}
    window.Date=TestDate;
    window.setTimeout=(fn,ms=0,...args)=>{
      if(ms<1000)return timeoutBefore(fn,ms,...args);
      const key=id--;tasks.set(key,{at:now+ms,run:()=>fn(...args)});return key
    };
    window.clearTimeout=key=>{if(!tasks.delete(key))clearBefore(key)};
    window.__testClock={advance(ms){const end=now+ms;let steps=0;
      for(;;){const next=[...tasks].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;
        if(++steps>1000)throw Error('UI timer loop');now=next[1].at;tasks.delete(next[0]);next[1].run()}
      now=end},restore(){window.Date=DateBefore;window.setTimeout=timeoutBefore;window.clearTimeout=clearBefore;tasks.clear();delete window.__testClock}}
  })()`)
  return {
    advance: async ms => { await ui.evaluate(`window.__testClock.advance(${ms});void 0`); await ui.frames() },
    restore: () => ui.evaluate('window.__testClock.restore();void 0'),
  }
}

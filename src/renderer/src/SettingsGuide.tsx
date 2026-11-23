import { type GuideItem, roomGuide, tourGuide } from './onboarding'

const GuideList = ({ items }: { items: readonly GuideItem[] }) => <dl className="guide-list">
  {items.map(item => <div key={item.title}><dt>{item.title}</dt><dd>{item.body}</dd></div>)}
</dl>

export function SettingsGuide({ disabled, onReplay }: { disabled: boolean; onReplay: () => void }) {
  return <>
    <section className="settings-group">
      <h4>基础功能</h4>
      <GuideList items={tourGuide(window.api.platform)}/>
      <div className="guide-replay">
        <button type="button" disabled={disabled} onClick={onReplay}>重新查看引导</button>
        <p className="hint">会关闭设置，未保存的修改不会保留。</p>
      </div>
    </section>
    <section className="settings-group">
      <h4>直播间</h4>
      <GuideList items={roomGuide(window.api.platform)}/>
    </section>
  </>
}

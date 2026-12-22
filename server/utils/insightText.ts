import { parseOptionalStringParam } from './http'
import type { ChangeResult } from './store/changes'
import type { Dim, Finding } from './store/insights'

/**
 * Wording of the diagnosis, shared by the page, the REST API and MCP so a user and their AI
 * read the same sentences. zh and en must cover the same kinds (checked in tests).
 */
export type Lang = 'zh' | 'en'
export const parseLang = (q: Record<string, unknown>): Lang => parseOptionalStringParam(q.lang, 'lang')?.startsWith('zh') ? 'zh' : 'en'

const CHANNELS: Record<Lang, Record<string, string>> = {
  zh: { direct: '直接访问', organic_search: '自然搜索', ai: 'AI 助手', social: '社交媒体', referral: '外部引荐', email: '邮件', paid: '付费广告', campaign: '其他活动' },
  en: { direct: 'Direct', organic_search: 'Organic search', ai: 'AI assistants', social: 'Social', referral: 'Referral', email: 'Email', paid: 'Paid ads', campaign: 'Other campaigns' },
}
const DEVICES: Record<Lang, Record<string, string>> = {
  zh: { desktop: '桌面', mobile: '手机', tablet: '平板' },
  en: { desktop: 'Desktop', mobile: 'Mobile', tablet: 'Tablet' },
}
const ENGINES_ZH: Record<string, string> = { Doubao: '豆包', Yuanbao: '元宝', Qwen: '千问', ERNIE: '文心', Metaso: '秘塔', GLM: '智谱清言' }

/** Display name of a group, e.g. device "mobile/Safari" → "手机上的 Safari". */
export function segmentLabel(lang: Lang, dim: Dim, value: string): string {
  if (dim === 'channel')
    return CHANNELS[lang][value] ?? value
  if (dim === 'device')
    return DEVICES[lang][value] ?? value
  if (dim === 'ai_engine')
    return (lang === 'zh' && ENGINES_ZH[value]) || value
  if (dim === 'referrer')
    return value === 't.co' ? 'X (t.co)' : value
  if (dim === 'browser') {
    const [device = '', browser = ''] = value.split('/')
    const on = DEVICES[lang][device] ?? device
    return lang === 'zh' ? `${on}上的 ${browser}` : `${browser} on ${on.toLowerCase()}`
  }
  if (dim === 'country') {
    try {
      return new Intl.DisplayNames([lang], { type: 'region' }).of(value) || value
    }
    catch {
      return value
    }
  }
  return value
}

export const pct = (r: number) => `${Number((r * 100).toFixed(Math.abs(r) < 0.1 ? 1 : 0))}%`

/** `period`: set when the range does not end today, so "last N days" would be wrong. */
type Ctx = { days: number, goal: string, period: string | null }
type Raw = Pick<Finding, 'kind' | 'segment' | 'impact' | 'data'>
type Text = [title: string, evidence: string, action: string]
type Kind = (d: any, c: Ctx, label: string, f: Raw) => Text

const list = (pages: Array<{ path: string }>, sep: string) => pages.map(p => p.path).join(sep)
export const amount = (n: number) => n >= 100 ? Math.round(n).toLocaleString('en-US') : String(Number(n.toFixed(2)))
const zhWhen = (c: Ctx) => c.period ? `${c.period} 期间` : `近 ${c.days} 天`
const enWhen = (c: Ctx) => c.period ? `from ${c.period}` : `in the last ${c.days} days`
const zhChanged = (d: any, otherwise: string) => d.changes.length ? `这段时间记录过的改动：${d.changes.slice(0, 3).map((c: any) => `${c.day} ${c.title}`).join('；')}。先从它们查起。` : otherwise
const enChanged = (d: any, otherwise: string) => d.changes.length ? `Recorded in this period: ${d.changes.slice(0, 3).map((c: any) => `${c.day} ${c.title}`).join('; ')}. Check those first.` : otherwise
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
const converts = (label: string) => `${label} ${label.endsWith('s') ? 'convert' : 'converts'}`
const zhCost = (d: any) => `每个转化花 ${amount(d.costPer)}，其他活动是 ${amount(d.otherCostPer)}`
const enCost = (d: any) => `${amount(d.costPer)} per conversion against ${amount(d.otherCostPer)} for other campaigns`

/** Evidence shared by every "this group vs its peers" finding. */
const zhGroup = (peers: string) => (d: any, c: Ctx, f: Raw) =>
  `${zhWhen(c)} ${d.visitors} 个访客里有 ${d.converted} 个完成「${c.goal}」，转化率 ${pct(d.rate)}；${peers}是 ${pct(d.restRate)}。${
    !f.impact ? '' : d.rate < d.restRate ? `追平的话，同样的流量大约多 ${f.impact} 个转化。` : `按这个转化率，流量多一半大约多 ${f.impact} 个转化。`}`
const enGroup = (peers: string) => (d: any, c: Ctx, f: Raw) =>
  `${d.converted} of ${d.visitors} visitors ${enWhen(c)} reached "${c.goal}": ${pct(d.rate)}, against ${pct(d.restRate)} for ${peers}.${
    !f.impact ? '' : d.rate < d.restRate ? ` Closing the gap would add about ${many(f.impact!, 'conversion')} from the same traffic.` : ` At this rate, half as much traffic again would add about ${many(f.impact!, 'conversion')}.`}`

const zh: Record<string, Kind> = {
  no_data: (_, c) => ['还没有收到访问数据', `${zhWhen(c)}没有记录到任何访问。`, '先在网站里装上埋点代码（「接入」页可以直接复制）。装好后打开自己的网站看一眼，几秒内这里就会有数据。'],
  no_goal: (d, c) => ['还没有设转化目标', `没有目标就只能看流量，判断不了哪个来源更值得投。${d.candidates.length ? `${zhWhen(c)}出现过的动作里，最像转化的是「${d.candidates[0].value}」（${d.candidates[0].visitors} 人）。` : ''}`, d.candidates.length ? '挑一个最接近成交的动作设为目标。都不合适的话，在注册或付款成功的地方加一行 pulse.track(\'signup\')。' : '在注册或付款成功的地方加一行 pulse.track(\'signup\')，再把它设为目标。'],
  low_sample: (d, c) => ['转化次数太少，分组结论先别当真', `${zhWhen(c)}一共 ${d.converted} 个人完成「${c.goal}」，分到各个来源就更少了。`, `${c.days < 90 ? '把时间拉长到 90 天再看，或者先' : '先'}选一个更靠前、更常发生的动作当目标，例如点了注册按钮。`],
  unlinked: (d, c) => [`${d.unlinked} 个转化看不出来自哪里`, `这些「${c.goal}」是后端上报的，没带访客编号，和前面的访问对不上。另外 ${d.converted} 个能对上。`, '前端用 localStorage.getItem(\'pulse_vid\') 取到访客编号，下单时一起传给后端，后端上报时填进 visitorId。'],

  channel_weak: (d, c, label, f) => [`${label}的转化明显偏低`, zhGroup('其他来源')(d, c, f), f.segment?.value === 'ai'
    ? '从 AI 过来的人已经看过摘要，落地页再介绍一遍没有用。把他们要的细节、对比和下一步放到最前面。'
    : f.segment?.value === 'paid'
      ? `先别加预算。打开广告指向的 ${d.landing ?? '页面'}，看第一屏说的和广告说的是不是同一件事，按钮是不是一眼能看到。改完两周还没起色，就把这部分预算挪走。`
      : '这些人多半还没打算买。给一个更轻的下一步（看演示、订阅、试用），或者把链接从首页换到和来源内容对得上的页面。'],
  channel_strong: (d, c, label, f) => [`${label}的转化明显偏高`, zhGroup('其他来源')(d, c, f), f.segment?.value === 'ai'
    ? 'AI 推荐来的人更容易转化，值得专门做。先保证已经被推荐的页面内容是新的，再按同样的写法补上相近问题的页面。'
    : '把投入往这里加：多做同类内容，多谈同类来源，付费预算的定向也往这批人靠。加量时盯住转化率，明显往下掉就停在那个量。'],
  campaign_weak: (d, c, label, f) => [`活动「${label}」的转化明显偏低`, zhGroup('其他访客')(d, c, f), !d.otherCostPer
    ? `先停止加钱。这些人主要进的是 ${d.landing}，换一个落地页跑一周：转化上来了是页面问题，没上来是人不对，就把预算挪给转化高的活动。`
    : d.costPer && d.costPer <= d.otherCostPer
      ? `先别砍：${zhCost(d)}，算下来不贵。改好它指向的 ${d.landing}，成本还能更低。`
      : `先减预算：${d.costPer ? zhCost(d) : '钱花了，还没换来一个转化'}。换掉它指向的 ${d.landing}，小量跑一周，成本降不下来就停。`],
  campaign_strong: (d, c, label, f) => [`活动「${label}」的转化明显偏高`, zhGroup('其他访客')(d, c, f), d.costPer > d.otherCostPer
    ? `先别急着加：${zhCost(d)}，转化率高但更贵。先把点击成本压下来，再放量。`
    : `${d.otherCostPer ? `成本也低：${zhCost(d)}。` : ''}先给它加预算，每次加两三成，看一周转化率有没有掉。把它的人群、文案和落地页用到表现差的活动上。`],
  budget_shift: (d, c) => [`把「${d.from.value}」的预算挪一部分到「${d.to.value}」`, `${zhWhen(c)}前者花了 ${amount(d.from.spend)}，${d.from.converted ? `换来 ${d.from.converted} 个转化，每个 ${amount(d.from.costPer)}` : '一个转化也没有'}；后者花了 ${amount(d.to.spend)}，换来 ${d.to.converted} 个，每个 ${amount(d.to.costPer)}。`, '先挪两三成，跑一周。后者每个转化的花费没有明显变贵，就继续挪。'],
  spend_unmatched: (d, c, label) => [`「${label}」花了钱，但没看到它带来的访客`, `${zhWhen(c)}记了 ${amount(d.spend)} 的花费，却没有一次访问带着这个标记。`, '打开广告里的链接，看 utm_source、utm_medium、utm_campaign 和这里写的是不是一样，再看落地页跳转时有没有把参数丢掉。'],
  referrer_weak: (d, c, label, f) => [`从 ${label} 来的人转化明显偏低`, zhGroup('其他访客')(d, c, f), `看一眼那边是怎么介绍你的：说法和 ${d.landing} 的第一屏对不上，人进来就走。能改介绍就改，或者把链接换到更对得上的页面。只是来凑热闹的，就别再往那里花时间。`],
  referrer_strong: (d, c, label, f) => [`从 ${label} 来的人转化明显偏高`, zhGroup('其他访客')(d, c, f), '去那边多出现几次：回答问题、发更新、谈一次合作，再找几个读者相近的地方。自己发的链接带上 utm_source，之后分得清是哪一次带来的。'],
  country_weak: (d, c, label, f) => [`${label}访客的转化明显偏低`, zhGroup('其他地区')(d, c, f), '有付费投放的话，先把这里排除或降价。如果这里本来就是目标市场，检查语言、币种和支付方式。'],
  country_strong: (d, c, label, f) => [`${label}访客的转化明显偏高`, zhGroup('其他地区')(d, c, f), '付费投放的地域定向优先给这里，再考虑做当地语言的页面。'],
  device_weak: (d, c, label, f) => [`${label}访客的转化明显偏低`, zhGroup('其他设备')(d, c, f), `用真机从进站走到「${c.goal}」：按钮有没有被挡住，表单好不好填，弹窗关不关得掉，首屏多久出来。`],
  browser_weak: (d, c, label, f) => [`${label}转化明显偏低`, zhGroup('同类设备的其他浏览器')(d, c, f), '多半是兼容问题。用这个浏览器走一遍转化路径，留意控制台报错和点了没反应的按钮。'],
  landing_weak: (d, c, label, f) => [`从 ${label} 进来的人转化明显偏低`, zhGroup('从其他页面进来的')(d, c, f), d.bounceRate > d.restBounceRate * 1.15
    ? `${pct(d.bounceRate)} 的访问只看了这一页就走（其他页面 ${pct(d.restBounceRate)}）。第一屏要直接回答他们点进来想解决的问题，再给出下一步。`
    : '人留下来看了，但没有行动。把下一步按钮放进正文，补上价格、案例或试用这类能打消顾虑的内容。'],
  landing_strong: (d, c, label, f) => [`从 ${label} 进来的人转化明显偏高`, zhGroup('从其他页面进来的')(d, c, f), '多给这个页面引流：广告、社媒和站内链接优先指向它，再把它的写法用到转化低的页面。'],
  search_landing_weak: (d, c, label, f) => [`搜到 ${label} 的人转化明显偏低`, zhGroup('搜到其他页面的人')(d, c, f), '搜的人想找的和页面给的可能对不上。在 Search Console 查这页对应的搜索词，按那个意图改标题和第一段，再在正文里放明确的下一步。'],
  search_landing_strong: (d, c, label, f) => [`搜到 ${label} 的人转化明显偏高`, zhGroup('搜到其他页面的人')(d, c, f), '搜这类词的人更可能成交。围绕同一主题再写几篇，并从其他页面链接过来。'],

  rate_down: (d, c, _, f) => ['整体转化率在下降', `「${c.goal}」的转化率从上一个 ${c.days} 天的 ${pct(d.previousRate)} 降到 ${pct(d.rate)}，大约少了 ${f.impact} 个转化。`, zhChanged(d, '对照这段时间上线过的改动和新开的流量来源，先查掉得最多的那一组。')],
  single_source: d => [`${pct(d.share)} 的转化来自${d.label}`, `${d.converted} 个转化集中在一个来源，它一波动，整体就跟着掉。`, `拿出一小部分精力试第二个来源${d.next ? `，可以从${d.next}开始` : ''}。`],
  untagged: d => [`${pct(d.share)} 的访客查不到来源`, `${d.visitors} 个访客直接打开了内页（不是首页）。这通常是没打标记的链接、App 里的转发，或者 AI 应用带来的。`, '以后发出去的链接都带上 utm_source 和 utm_medium，广告再加 utm_campaign，这部分就能分清了。'],

  search_down: (d, c) => ['搜索流量整体在下降', `搜索访客从上一个 ${c.days} 天的 ${d.before} 个降到 ${d.now} 个${d.pages.length ? `，掉得最多的是 ${list(d.pages, '、')}` : ''}。`, zhChanged(d, '先在 Search Console 看是排名掉了还是收录少了。最近改过域名、网址结构、robots.txt 或做过改版的，先从那里查。')],
  search_page_down: (d, c, label) => [`${label} 的搜索流量掉了 ${pct(1 - d.now / d.before)}`, `搜索访客从上一个 ${c.days} 天的 ${d.before} 个降到 ${d.now} 个。`, zhChanged(d, '在 Search Console 看这页是排名掉了还是没被收录，再看内容是不是过期、标题是不是改过、有没有自己的另一个页面在抢同一个词。')],
  search_page_up: (d, c, label) => [`${label} 的搜索流量涨到 ${Number((d.now / d.before).toFixed(1))} 倍`, `搜索访客从上一个 ${c.days} 天的 ${d.before} 个涨到 ${d.now} 个。`, '趁势加码：补全这页没回答到的问题，从高流量页面链接过来，同一主题再写一两篇。'],
  search_home_only: d => ['搜索来的人几乎都落在首页', `${d.visitors} 个搜索访客里 ${pct(d.share)} 进的是首页，多半是已经知道你名字的人。`, '缺的是能被搜到的内容页。先挑 3 个用户会直接搜的具体问题，各写一页，标题就用那个问题。'],

  ai_none: (d, c) => ['还没有 AI 带来的访客', `${zhWhen(c)}${d.visitors} 个访客里，没有一个标明来自 ChatGPT、Perplexity、豆包这类 AI。手机 App 常常不带来源，实际可能略多。`, '先查 robots.txt 有没有挡住 OAI-SearchBot、PerplexityBot 和 Claude-SearchBot，再确认正文在服务器返回的 HTML 里就有，不靠脚本加载。都没问题的话，补能直接回答具体问题的页面。'],
  ai_pages: d => ['AI 已经在推荐这些页面', `${d.visitors} 个访客来自 AI，进入最多的是 ${d.pages.map((p: any) => `${p.path}（${p.visitors} 人）`).join('、')}。`, '把这几页当重点维护：数据和日期保持最新，结论放在最前面。再看它们回答的是什么问题，按同样的写法补相近的问题。'],
  ai_gap: d => ['这些页面搜得到，但 AI 没推荐过', `${d.pages.map((p: any) => `${p.path}（${p.searchVisitors} 个搜索访客）`).join('、')}。按全站比例本该各有几个 AI 访客，实际一个也没有。`, '挑一页先改：开头用两三句话直接给结论，补上只有你有的数据、对比或实测结果，写清楚更新时间。'],

  exit_page: d => [`很多人看到 ${d.path} 就走了`, `看过不止一页又没转化的访问里，${d.seen} 次到过这页，${d.left} 次在这页结束（${pct(d.rate)}）；其他页面平均 ${pct(d.averageRate)}。`, '这一页有东西让人打退堂鼓。看价格、必填项、报错和加载速度；拿不准就在这页放一个「哪里没说清楚」的反馈入口。'],
  funnel_step: (d) => [`「${d.funnel}」第 ${d.step} 步流失最多`, `${d.from.visitors} 人到了 ${d.from.value}，只有 ${d.to.visitors} 人走到 ${d.to.value}（${pct(d.rate)}）。${d.byDevice.length > 1 ? `${d.byDevice.map((x: any) => `${x.device} ${pct(x.rate)}`).join('，')}。` : ''}`, '看这两步之间隔着什么：要不要登录，表单多长，按钮是不是清楚。一次只改一处，改完记一笔，之后好对比。'],
}

const en: Record<string, Kind> = {
  no_data: (_, c) => ['No visits recorded yet', `Nothing came in ${enWhen(c)}.`, 'Add the tracking snippet to your site (copy it from the Connect tab), then open your site once. Data shows up here within seconds.'],
  no_goal: (d, c) => ['No conversion goal yet', `Without a goal, Pulse can count traffic but not tell which source is worth paying for.${d.candidates.length ? ` The likeliest candidate ${enWhen(c)} is "${d.candidates[0].value}" (${many(d.candidates[0].visitors, 'person', 'people')}).` : ''}`, d.candidates.length ? 'Pick the action closest to a sale as the goal. If none fits, call pulse.track(\'signup\') where a signup or payment succeeds.' : 'Call pulse.track(\'signup\') where a signup or payment succeeds, then make it a goal.'],
  low_sample: (d, c) => ['Too few conversions to compare groups', `${many(d.converted, 'person', 'people')} reached "${c.goal}" ${enWhen(c)}, and each source has only a share of that.`, `${c.days < 90 ? 'Look at 90 days instead, or pick' : 'Pick'} an earlier, more frequent action as the goal, such as clicking the signup button.`],
  unlinked: (d, c) => [`${d.unlinked} conversions have no known source`, `These "${c.goal}" events came from a backend without a visitor id, so they cannot be matched to a visit. ${d.converted} others can.`, 'Read localStorage.getItem(\'pulse_vid\') in the browser, pass it along with the order, and send it as visitorId from the backend.'],

  channel_weak: (d, c, label, f) => [`${converts(label)} well below the rest`, enGroup('other sources')(d, c, f), f.segment?.value === 'ai'
    ? 'People coming from an AI have already read a summary, so another introduction does not help. Lead with the details, comparisons and next step they came for.'
    : f.segment?.value === 'paid'
      ? `Hold the budget. Open ${d.landing ?? 'the page'} the ads point to: does the first screen say the same thing as the ad, and is the button obvious? If two weeks of fixes change nothing, move the money.`
      : 'Most of these people are not ready to buy. Offer a lighter next step (demo, newsletter, trial), or link to a page that matches the source instead of the homepage.'],
  channel_strong: (d, c, label, f) => [`${converts(label)} well above the rest`, enGroup('other sources')(d, c, f), f.segment?.value === 'ai'
    ? 'People sent by an AI convert better, so this deserves its own effort. Keep the pages already being recommended up to date, then cover neighbouring questions in the same way.'
    : 'Put more here: more of the same content, more sources like it, and ad targeting closer to these people. Watch the conversion rate as you scale and stop where it clearly drops.'],
  campaign_weak: (d, c, label, f) => [`Campaign "${label}" converts well below the rest`, enGroup('other visitors')(d, c, f), !d.otherCostPer
    ? `Stop adding budget. Most of these people enter at ${d.landing}. Try another landing page for a week: if conversion recovers it was the page, if not it is the audience, so move the money to a campaign that converts.`
    : d.costPer && d.costPer <= d.otherCostPer
      ? `Do not cut it yet: ${enCost(d)}, so it is not expensive. Improving ${d.landing}, where it sends people, would lower the cost further.`
      : `Reduce the budget: ${d.costPer ? enCost(d) : 'the money has not bought a single conversion'}. Replace ${d.landing}, where it sends people, run it small for a week, and stop if the cost does not come down.`],
  campaign_strong: (d, c, label, f) => [`Campaign "${label}" converts well above the rest`, enGroup('other visitors')(d, c, f), d.costPer > d.otherCostPer
    ? `Do not scale it yet: ${enCost(d)}. It converts well but costs more, so bring the cost per click down first.`
    : `${d.otherCostPer ? `It is cheap too: ${enCost(d)}. ` : ''}Raise its budget 20–30% at a time and check that conversion holds for a week. Reuse its audience, copy and landing page in the weaker campaigns.`],
  budget_shift: (d, c) => [`Move part of the budget from "${d.from.value}" to "${d.to.value}"`, `The first cost ${amount(d.from.spend)} ${enWhen(c)} and ${d.from.converted ? `brought ${many(d.from.converted, 'conversion')}, ${amount(d.from.costPer)} each` : 'brought no conversions'}; the second cost ${amount(d.to.spend)} and brought ${d.to.converted}, ${amount(d.to.costPer)} each.`, 'Move 20–30% first and run it for a week. If the second one stays about as cheap per conversion, keep moving.'],
  spend_unmatched: (d, c, label) => [`Money spent on "${label}", but no visitors seen from it`, `A cost of ${amount(d.spend)} was recorded ${enWhen(c)}, yet no visit carries this tag.`, 'Open the link used in the ad and check that utm_source, utm_medium and utm_campaign match what is written here, then check that redirects on the landing page keep them.'],
  referrer_weak: (d, c, label, f) => [`People coming from ${label} convert well below the rest`, enGroup('other visitors')(d, c, f), `Look at how you are described there. If it does not match the first screen of ${d.landing}, people leave at once: fix the description, or point the link to a page that fits. If they only come out of curiosity, stop spending time there.`],
  referrer_strong: (d, c, label, f) => [`People coming from ${label} convert well above the rest`, enGroup('other visitors')(d, c, f), 'Show up there more often: answer questions, post updates, arrange a collaboration, then find a few places with similar readers. Add utm_source to the links you post, so you can tell which one worked.'],
  country_weak: (d, c, label, f) => [`Visitors from ${label} convert well below the rest`, enGroup('other places')(d, c, f), 'If you run ads, exclude it or bid less there. If it is a target market, check language, currency and payment methods.'],
  country_strong: (d, c, label, f) => [`Visitors from ${label} convert well above the rest`, enGroup('other places')(d, c, f), 'Aim paid targeting here first, then consider a page in the local language.'],
  device_weak: (d, c, label, f) => [`${label} visitors convert well below the rest`, enGroup('other devices')(d, c, f), `Walk from arrival to "${c.goal}" on a real device: is a button covered, is the form painful, can pop-ups be closed, how long until the first screen shows?`],
  browser_weak: (d, c, label, f) => [`${label} converts well below the rest`, enGroup('other browsers on the same kind of device')(d, c, f), 'Usually a compatibility bug. Walk the conversion path in this browser and watch for console errors and buttons that do nothing.'],
  landing_weak: (d, c, label, f) => [`People entering at ${label} convert well below the rest`, enGroup('people entering elsewhere')(d, c, f), d.bounceRate > d.restBounceRate * 1.15
    ? `${pct(d.bounceRate)} of visits see only this page (${pct(d.restBounceRate)} elsewhere). Make the first screen answer the question that brought them here, then offer the next step.`
    : 'They stay and read, but do not act. Put the next step inside the content, and add pricing, examples or a trial to settle doubts.'],
  landing_strong: (d, c, label, f) => [`People entering at ${label} convert well above the rest`, enGroup('people entering elsewhere')(d, c, f), 'Send more traffic here: point ads, social posts and internal links at it, then borrow its approach for the weaker pages.'],
  search_landing_weak: (d, c, label, f) => [`People who find ${label} in search convert well below the rest`, enGroup('people finding other pages')(d, c, f), 'The page may not match what they searched for. Look up its queries in Search Console, rewrite the title and first paragraph for that intent, and put a clear next step in the text.'],
  search_landing_strong: (d, c, label, f) => [`People who find ${label} in search convert well above the rest`, enGroup('people finding other pages')(d, c, f), 'These searches come from likely buyers. Write more on the same topic and link to it from other pages.'],

  rate_down: (d, c, _, f) => ['The overall conversion rate is falling', `"${c.goal}" went from ${pct(d.previousRate)} in the previous ${c.days} days to ${pct(d.rate)}, about ${many(f.impact!, 'fewer conversion')}.`, enChanged(d, 'Go through what shipped and which traffic sources started in this period, beginning with the group that fell the most.')],
  single_source: d => [`${pct(d.share)} of conversions come from ${d.label}`, `${d.converted} conversions depend on one source, so any wobble there hits the total.`, `Spend a little effort on a second source${d.next ? `, starting with ${d.next}` : ''}.`],
  untagged: d => [`${pct(d.share)} of visitors have no known source`, `${d.visitors} visitors opened an inner page directly. That usually means untagged links, shares inside apps, or AI apps.`, 'Add utm_source and utm_medium to every link you post, plus utm_campaign for ads, and this group becomes readable.'],

  search_down: (d, c) => ['Search traffic is falling overall', `Search visitors went from ${d.before} in the previous ${c.days} days to ${d.now}${d.pages.length ? `, with the biggest losses on ${list(d.pages, ', ')}` : ''}.`, enChanged(d, 'Check in Search Console whether rankings or indexing fell. If you recently changed the domain, URLs, robots.txt or the design, start there.')],
  search_page_down: (d, c, label) => [`Search traffic to ${label} fell ${pct(1 - d.now / d.before)}`, `Search visitors went from ${d.before} in the previous ${c.days} days to ${d.now}.`, enChanged(d, 'In Search Console, check whether the page lost rankings or dropped out of the index. Then check for outdated content, a changed title, or another of your pages competing for the same query.')],
  search_page_up: (d, c, label) => [`Search traffic to ${label} grew ${Number((d.now / d.before).toFixed(1))}×`, `Search visitors went from ${d.before} in the previous ${c.days} days to ${d.now}.`, 'Build on it: answer what the page still leaves open, link to it from busy pages, and write one or two more on the topic.'],
  search_home_only: d => ['Almost all search visitors land on the homepage', `${pct(d.share)} of ${d.visitors} search visitors enter there, mostly people who already know your name.`, 'What is missing is content that can be found. Pick three specific questions your users would search for and write one page for each, with the question as the title.'],

  ai_none: (d, c) => ['No visitors from AI assistants yet', `None of ${d.visitors} visitors ${enWhen(c)} is marked as coming from ChatGPT, Perplexity or similar. Mobile apps often hide the source, so the real number may be slightly higher.`, 'Check that robots.txt does not block OAI-SearchBot, PerplexityBot or Claude-SearchBot, and that the main text is in the HTML your server returns rather than loaded by script. If both are fine, add pages that directly answer specific questions.'],
  ai_pages: d => ['AI assistants already recommend these pages', `${d.visitors} visitors came from an AI, most of them entering at ${d.pages.map((p: any) => `${p.path} (${p.visitors})`).join(', ')}.`, 'Treat these pages as priorities: keep figures and dates current and lead with the conclusion. Then see which question each one answers and cover neighbouring questions the same way.'],
  ai_gap: d => ['Found in search, never recommended by AI', `${d.pages.map((p: any) => `${p.path} (${p.searchVisitors} search visitors)`).join(', ')}. At the site's usual ratio each should have had a few AI visitors; none did.`, 'Start with one page: open with the answer in two or three sentences, add data, comparisons or test results only you have, and show when it was updated.'],

  exit_page: d => [`Many people leave at ${d.path}`, `Of longer visits that did not convert, ${d.seen} reached this page and ${d.left} ended there (${pct(d.rate)}), against ${pct(d.averageRate)} for other pages.`, 'Something here puts people off. Look at price, required fields, errors and load time; if unsure, add a "what was unclear?" prompt to the page.'],
  funnel_step: (d) => [`"${d.funnel}" loses most people at step ${d.step}`, `${d.from.visitors} people reached ${d.from.value} and only ${d.to.visitors} went on to ${d.to.value} (${pct(d.rate)}).${d.byDevice.length > 1 ? ` ${d.byDevice.map((x: any) => `${x.device} ${pct(x.rate)}`).join(', ')}.` : ''}`, 'Look at what stands between the two steps: a login, a long form, an unclear button. Change one thing at a time and record it so you can compare later.'],
}

export const FINDING_TEXT = { zh, en }

export function describeFinding(lang: Lang, f: Raw, c: Ctx) {
  const label = f.segment ? segmentLabel(lang, f.segment.dim, f.segment.value) : ''
  const [title, evidence, action] = FINDING_TEXT[lang][f.kind]!(f.data, c, label, f)
  return { title, evidence, action }
}

const TREND = {
  zh: { up: '明显上升', down: '明显下降', same: '没有明显变化', unknown: '转化太少，还看不出变化' },
  en: { up: 'clearly up', down: 'clearly down', same: 'no clear change', unknown: 'too few conversions to tell' },
}

/** What happened after a recorded change, in one or two sentences. */
export function describeChange(lang: Lang, r: ChangeResult, goal: string) {
  if (r.status !== 'ready') {
    return {
      zh: { waiting: `满一周后才能对比，${r.readyOn} 再来看。`, no_baseline: '改动前的数据不够一周，没法对比。', old: '已经过去太久，不再对比。' },
      en: { waiting: `Needs a full week to compare. Check again on ${r.readyOn}.`, no_baseline: 'Less than a week of data before the change, so there is nothing to compare with.', old: 'Too long ago to compare.' },
    }[lang][r.status]
  }
  const { before, after, others } = r as Required<ChangeResult>
  const t = TREND[lang]
  if (lang === 'zh') {
    return `前后各 ${r.days} 天：访客 ${before.visitors} → ${after.visitors}（${t[r.visitors!]}）${
      goal ? `，转化率 ${pct(before.rate)} → ${pct(after.rate)}（${t[r.rate!]}）` : ''}。${
      others ? `同期其他访客 ${others.before.visitors} → ${others.after.visitors}${goal ? `，转化率 ${pct(others.before.rate)} → ${pct(others.after.rate)}` : ''}。` : ''}`
  }
  return `${r.days} days before and after: visitors ${before.visitors} → ${after.visitors} (${t[r.visitors!]})${
    goal ? `, conversion ${pct(before.rate)} → ${pct(after.rate)} (${t[r.rate!]})` : ''}.${
    others ? ` Everyone else over the same days: ${others.before.visitors} → ${others.after.visitors}${goal ? `, conversion ${pct(others.before.rate)} → ${pct(others.after.rate)}` : ''}.` : ''}`
}

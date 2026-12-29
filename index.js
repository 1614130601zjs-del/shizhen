import { extension_settings, getContext } from '/scripts/extensions.js';
import { saveSettingsDebounced, eventSource, event_types, getRequestHeaders } from '/script.js';
import { parseImageMarkers, makeTriggerId, TriggerRegistry } from './trigger-core.js';
import { initFloatBall, renderFloatBallSettings } from './float-ball.js';
import { initWorldbookModeManager } from './worldbook-manager.js';
import { buildShizhenVaultSnapshot } from './vault-adapter.js';

const EXT = 'shizhen';
const LEGACY_EXT = 'qinghui_lite';
// 更新检查要用的是酒馆 /api/extensions/* 接口认的"文件夹名"，跟上面 EXT（设置里存数据用的 key）是两回事——
// 不管仓库被克隆成什么文件夹名，都直接从这个模块自己的加载地址里取真实目录名，不写死成 qinghui-lite。
const EXT_FOLDER_NAME=(()=>{try{const seg=new URL(import.meta.url).pathname.split('/').filter(Boolean);return seg[seg.length-2]||'qinghui-lite';}catch{return 'qinghui-lite';}})();
const defaults = { enabled:true, autoUpdateCheck:true, activeConfigMode:'combo', downloadFormat:'png', historyColumns:3, chatAlbumStyle:'classic', vibes:[], combinations:[], activeComboIndex:-1, globalComboIndex:-1, sbComboIndex:-1, extraNegative:'', bodySize:'', recordLimit:800, requestTimeoutSec:180, sbSize:'', eggComboIndex:-1, eggSize:'', phoneComboIndex:-1, phoneSize:'', activeVibeIndex:-1, activeVibeStrength:null, activePresetIndex:-1, bindings:[], provider:'novelai', endpoint:'', apiKey:'', naiApiKey:'', naiThirdEndpoint:'', naiThirdKey:'', naiThirdProfiles:[], model:'gpt-image-1', size:'auto', quality:'medium', naiModel:'nai-diffusion-4-5-full', naiSteps:28, naiScale:5, naiCfgRescale:0, naiWidth:832, naiHeight:1216, naiSampler:'k_euler_ancestral', naiScheduler:'karras', naiNormalizeVibeStrengths:true, naiQualityMode:'standard', naiUcPreset:3, naiSeed:-1, prompt:'', negative:'', records:[], presets:[], characters:[], prompts:[], viewfinderRoles:[], workLibrary:[], workDisplayNames:{}, llmTagMode:'main', llmTagApiUrl:'', llmTagApiKey:'', llmTagModel:'', llmTagTemperature:1, llmTagSystemPrompt:'', llmTagUseWorldInfo:true, llmTagWiExcludedWorlds:[], llmTagWiExcludedEntryKeys:[], llmTagPresetIds:[], theaterComposeMode:'scene', theaterComposeSize:'', theaterComposeCombo:'', theaterComposeText:'', theaterComposeStyle:'egg', theaterMangaStyle:'eromanga', bodyMangaV5:false, bodyMangaStyle:'eromanga', bodyMangaWorldName:'', characterAppearanceMode:'inject' };
const $ = (s, root=document) => root.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// 角色卡相册与提示词图集共用同一套真实的相册工具栏、铺开页 DOM，避免两套排版逐渐分叉。
function renderAlbumToolbarMarkup({backAttribute='data-album-back',backLabel='所有相册',eyebrow='拾帧相册',title='PHOTO ALBUM',count=0,actionMarkup='' }={}){
 const backAttr=backAttribute==='data-prompt-gallery-back'?'data-prompt-gallery-back':'data-album-back';
 return '<div class="ql-album-toolbar"><button type="button" class="menu_button" '+backAttr+'>‹ '+esc(backLabel)+'</button><div class="ql-album-toolbar-title"><span>'+esc(eyebrow)+'</span><strong>'+esc(title)+'</strong><small>'+String(Number(count)||0)+' 张照片</small></div>'+(actionMarkup||'')+'</div>';
}
function renderAlbumSpreadMarkup({items=[],page=0,photoMarkup,stepAttribute='data-spread-step'}={}){
 const pageSize=6,totalPages=Math.max(1,Math.ceil(items.length/pageSize));
 const safePage=Math.max(0,Math.min(totalPages-1,Number(page)||0));
 const stepAttr=stepAttribute==='data-prompt-gallery-step'?'data-prompt-gallery-step':'data-spread-step';
 const photos=typeof photoMarkup==='function'?items.slice(safePage*pageSize,(safePage+1)*pageSize).map(photoMarkup).join(''):'';
 return '<div class="ql-album-spread-book"><button type="button" class="menu_button ql-chat-image-arrow ql-chat-image-arrow-prev ql-album-page-arrow" '+stepAttr+'="-1" aria-label="上一页" '+(safePage===0?'disabled':'')+'><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><div class="ql-album-spread-grid" data-columns="2">'+photos+'</div><span class="ql-album-page-number" data-spread-page-number>'+(safePage+1)+'/'+totalPages+'</span><button type="button" class="menu_button ql-chat-image-arrow ql-chat-image-arrow-next ql-album-page-arrow" '+stepAttr+'="1" aria-label="下一页" '+(safePage>=totalPages-1?'disabled':'')+'><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button></div>';
}

let busy=false;
let libraryEditMode=false;
let presetBatchMode=false;
let vibePoolBatchMode=false;
const selectedVibePoolIds=new Set();
const selectedPresets=new Set();
const selectedPrompts=new Set();
const selectedCharacters=new Set();
let activeCharacterCardKey='';
let characterLibraryStarted=false;
let characterLibraryViewAll=false;
function cfg(){
 if(!extension_settings[EXT]){
  extension_settings[EXT]=extension_settings[LEGACY_EXT]||JSON.parse(JSON.stringify(defaults));
  if(extension_settings[LEGACY_EXT]){delete extension_settings[LEGACY_EXT];saveSettingsDebounced();}
 }
 const s=extension_settings[EXT];
 if(typeof s.enabled!=='boolean')s.enabled=true;
 if(!['combo','separate'].includes(s.activeConfigMode))s.activeConfigMode='combo';
 if(typeof s.naiNormalizeVibeStrengths!=='boolean')s.naiNormalizeVibeStrengths=true;
 if(s.model==='gpt-image-2.5-sunburst'){s.model='gpt-image-1';saveSettingsDebounced();}
 for(const key of ['records','presets','characters','prompts','vibes','bindings','combinations','customStyles','customAlbumStyles','workLibrary'])if(!Array.isArray(s[key]))s[key]=[];
 if(!Array.isArray(s.viewfinderRoles))s.viewfinderRoles=[];
 if(!s.workDisplayNames||typeof s.workDisplayNames!=='object'||Array.isArray(s.workDisplayNames))s.workDisplayNames={};
 // 画师串 / Vibe 的稳定 id：组合、角色绑定、当前选中都按 id 记住“是哪一条”，
 // 这样新增（插到最前面）、删除、排序后，各处保存的下标会自动跟着重新对齐，不会再“向上/向下顺一格”。
 {
  const uid=()=>Math.random().toString(36).slice(2,9)+Date.now().toString(36).slice(-4);
  for(const list of [s.presets,s.vibes]){const seen=new Set();for(const item of list){if(!item||typeof item!=='object')continue;if(!item.id||seen.has(item.id))item.id=uid();seen.add(item.id);}}
  // 同步规则：下标和 id 谁变了听谁的。
  //  - 下标自上次同步后被别处改过（用户在取景区/预设区手动切换、删除后调整下标）→ 以下标为准，重写 id；
  //  - 下标没动但列表变了（新增插到最前、排序）→ 以 id 为准，重算下标。
  // 以前只认 id，导致手动切换画师串/Vibe 后，下一次 cfg() 又被旧 id 拉回角色卡绑定的那一套。
  const sync=(holder,idxKey,idKey,list)=>{
   if(!holder||typeof holder!=='object')return;
   const mark='_ix_'+idxKey,cur=Number(holder[idxKey]??-1),last=holder[mark];
   if(holder[idKey]&&(last===undefined||cur===last)){
    const f=list.findIndex(x=>x&&x.id===holder[idKey]);
    if(cur!==f)holder[idxKey]=f;
   }else{
    holder[idKey]=cur>=0&&list[cur]?list[cur].id:'';
   }
   holder[mark]=Number(holder[idxKey]??-1);
  };
  for(const combo of s.combinations){sync(combo,'artistIndex','artistId',s.presets);sync(combo,'vibeIndex','vibeId',s.vibes);}
  for(const binding of s.bindings){sync(binding,'presetIndex','presetId',s.presets);sync(binding,'vibeIndex','vibeId',s.vibes);}
  sync(s,'activePresetIndex','activePresetId',s.presets);sync(s,'activeVibeIndex','activeVibeId',s.vibes);
 }
 if(typeof s.userAppearance!=='string')s.userAppearance='';
 // 将旧版单条用户外貌迁移为「用户外貌」分组中的普通词条，保留旧数据和取景区选择。
 if(!s.userAppearanceGroupMigrationV1){
  const legacyRole=(s.viewfinderRoles||[]).find(role=>Number(role?.libraryIndex)===-2&&String(role?.appearance||'').trim());
  const legacyAppearance=String(s.userAppearance||legacyRole?.appearance||'').trim();
  let legacyIndex=s.characters.findIndex(item=>item&&item.characterKey==='__user__'&&String(item.name||'')==='用户');
  if(legacyAppearance&&legacyIndex<0){
   s.characters.push({name:'用户',characterKey:'__user__',characterName:'用户外貌',characterAvatar:'',appearance:legacyAppearance,updatedAt:Date.now()});
   legacyIndex=s.characters.length-1;
  }
  const anyUserIndex=s.characters.findIndex(item=>item&&item.characterKey==='__user__');
  for(const role of s.viewfinderRoles){
   if(Number(role?.libraryIndex)===-2){
    const targetIndex=legacyIndex>=0?legacyIndex:anyUserIndex;
    role.libraryIndex=targetIndex>=0?targetIndex:-1;
    if(targetIndex>=0)role.appearance=String(s.characters[targetIndex].appearance||role.appearance||'');
   }
  }
  s.userAppearanceGroupMigrationV1=true;
  saveSettingsDebounced();
 }
 while(s.viewfinderRoles.length<2)s.viewfinderRoles.push({appearance:'',libraryIndex:-1});
 // 组合配置升级只补充新字段，不清空用户已有的 Vibe 或角色绑定。
 if(!s.comboMigrationV1){
  const comboFor=(artistIndex,vibeIndex)=>{let i=s.combinations.findIndex(c=>Number(c.artistIndex??-1)===Number(artistIndex??-1)&&Number(c.vibeIndex??-1)===Number(vibeIndex??-1));if(i<0){s.combinations.push({name:[s.presets[artistIndex]?.name,s.vibes[vibeIndex]?.name].filter(Boolean).join(' + ')||'旧配置组合',artistIndex:Number(artistIndex??-1),vibeIndex:Number(vibeIndex??-1),migrated:true});i=s.combinations.length-1;}return i;};
  for(const binding of s.bindings){if(!Number.isInteger(binding.combinationIndex)&&(Number(binding.presetIndex??-1)>=0||Number(binding.vibeIndex??-1)>=0))binding.combinationIndex=comboFor(binding.presetIndex,binding.vibeIndex);}
  if(Number(s.activePresetIndex??-1)>=0||Number(s.activeVibeIndex??-1)>=0)s.activeComboIndex=comboFor(s.activePresetIndex,s.activeVibeIndex);
  s.comboMigrationV1=true;saveSettingsDebounced();
 }
 let migrated=false;
 for(const vibe of s.vibes){
  if(!vibe||vibe._vibeMigrationVersion===1)continue;
  if(Array.isArray(vibe.entries)){
   for(const entry of vibe.entries){
    if(!entry||typeof entry.image==='string'&&entry.image.length>160||!entry.raw)continue;
    const extracted=extractUsableVibe(entry.raw);
    if(!extracted)continue;
    entry.image=extracted.image;
    if(entry.strength==null)entry.strength=extracted.strength;
    if(entry.informationExtracted==null)entry.informationExtracted=extracted.informationExtracted;
    migrated=true;
   }
   vibe.hasPayload=vibe.entries.some(entry=>typeof entry?.image==='string'&&entry.image.length>160);
  }
  vibe._vibeMigrationVersion=1;
 }
 if(qlVibeMigrate(s))migrated=true;
 if(migrated)saveSettingsDebounced();
 return s;
}
const triggerRegistry = new TriggerRegistry();
const autoTasks = new Set(); // 临时兼容旧入口状态；任务准入与状态以 triggerRegistry 为准。
function markers(text){return parseImageMarkers(text).map(({index,prompt,marker})=>({index,prompt,raw:marker}));}
// 判断某个 .mes_text 是否正处于酒馆的“编辑消息”状态。
// 上一版用“host 里有没有 textarea”来判断，结果发现几乎每条消息里都能找到一个 textarea
// （不管是酒馆自己预渲染但隐藏着的编辑框模板，还是代码块复制按钮插件塞进去的隐藏 textarea），
// 导致所有消息都被当成“正在编辑”而整体跳过渲染。改成同时要求元素真的可见（offsetParent 不为 null），
// 只有真正展开显示出来的编辑框才算数。
function isHostBeingEdited(host){
 if(!host)return false;
 if(host.isContentEditable)return true;
 const editable=host.querySelector('[contenteditable="true"]');
 if(editable&&editable.offsetParent!==null)return true;
 const ta=host.querySelector('#curEditTextarea,textarea.edit_textarea');
 if(ta&&ta.offsetParent!==null)return true;
 return false;
}
// 酒馆之外的东西（正则/前端美化框架、消息缓存等）可能把消息 HTML 重新序列化后写回：
// 元素的外观和 data-* 属性都在，但 addEventListener 绑定的监听、挂在元素对象上的 JS 状态（_qlBound / _qlCandidates 等）全丢了。
// 以前扫描看到“按钮/卡片已经存在”就直接跳过，结果刷新后看起来渲染好了却点不动，必须点小铅笔让酒馆重建消息才恢复。
// 现在用元素上的 JS 属性判断它是不是“活的”，不是活的就原地重新绑定（按钮）或重建（卡片）。
function bindInlineTrigger(button,entry){
 if(!button)return button;
 const wasBound=button._qlBound===true;
 button._qlBound=true;
 if(!wasBound){
  // 序列化丢监听时，按钮可能还停在“生成中…”的禁用态；此时没有任何在途请求，恢复成可点。
  if(button.dataset.qlBusy==='1'){button.dataset.qlBusy='0';button.disabled=false;if(/生成中/.test(button.textContent||''))button.textContent='定格此刻';}
  button.addEventListener('click',()=>runInlineImageTrigger(button,entry));
 }
 return button;
}
// 一条消息的“身份戳”：同一楼层、同一 swipe 序号下重新生成（Regenerate）会得到一条全新的消息，生成时间不同。
function messageStamp(messageIndex){
 const message=getContext()?.chat?.[Number(messageIndex)];
 if(!message)return '';
 return String(message.gen_started||message.extra?.gen_started||message.send_date||'');
}
// 记录属于当前消息：没有戳的旧记录视为属于当前消息（随后会被补上戳），有戳则必须一致。
function recordMatchesStamp(item,stamp){return !stamp||!item?.mesStamp||item.mesStamp===stamp;}
// 找到某个元素所在的 .mes；状态栏可能在 iframe 里，要顺着 frameElement 回到酒馆主文档。
function mesElementOf(target){
 let node=target;
 for(let depth=0;node&&depth<6;depth++){
  const mes=node.closest?.('.mes[mesid]');
  if(mes)return mes;
  const win=node.ownerDocument?.defaultView;
  node=win&&win.frameElement?win.frameElement:null;
 }
 return null;
}
let qlGenerationActive=false;
let qlGenerationTimer=null;
let qlTheaterFilterKey=''; // 小剧场页面当前选中的角色筛选（空字符串＝全部）。
function qlGenLoader(){const d=document.createElement('div');d.className='ql-gen-loader';d.innerHTML='<div class="ql-gen-loader-title">正在生成图片…</div><div class="ql-gen-loader-bar"><i></i></div><button type="button" class="menu_button ql-gen-stop">停止</button>';d.querySelector('.ql-gen-stop').onclick=()=>{qlCancelAllImages();};return d;}
function qlSetGenerationActive(v){qlGenerationActive=v;clearTimeout(qlGenerationTimer);if(v)qlGenerationTimer=setTimeout(()=>{qlGenerationActive=false;},180000);}
// ===== 正文标记渲染 =====
// 以前只在“单个文本节点”里找 image###…###：标记一旦被 <br>、markdown（<em>/<strong>）或段落拆成多个节点就找不到，
// 原文留着，扫描又把按钮 append 到消息最底部——这就是“底部又出现按钮 / 一条消息里重复好几套”的来源。
// 现在把整条消息的文本节点按顺序拼成一份“逻辑文本”（<br> 当换行、不同段落之间补换行），在逻辑文本上匹配标记，
// 再用 Range 跨节点把标记原位替换成按钮；按钮位置永远就是标记所在的位置。
// （思路参考智绘姬的 findAndReplaceInElement，代码为自行实现。）
const QL_MARKER_SRC='image###([\\s\\S]*?)###';
// 标题标记用跟 image###…### 完全一样的“纯文字口令”写法，不用尖括号标签——
// 之前试过 <img-title>…</img-title>，结果酒馆把消息当 HTML 渲染时，浏览器/酒馆自带的内容过滤
// 会把这种看起来像标签的东西直接当成一个未知 HTML 标签处理掉（标签被吃掉，只剩里面的纯文字），
// 等我们的代码扫描消息 DOM 的时候，原文里早就找不到任何“<img-title>”这几个字符了，所以渲染不出来。
// title###…### 长得不像任何合法标签，不会被当成 HTML 解析/过滤掉，能完整原样留在消息文字里。
const QL_TITLE_MARKER_SRC='title###([\\s\\S]*?)###';
const QL_SKIP_SELECTOR='script,style,textarea,pre,code,button,.ql-chat-image,.ql-inline-image-trigger';
const QL_BLOCK_SELECTOR='p,div,li,blockquote,h1,h2,h3,h4,h5,h6,pre,tr,td,th';
const qlNormalizePrompt=value=>String(value||'').replace(/\s+/g,' ').trim();
function qlCollectLogicalText(root){
 const infos=[];let text='',lastBlock=null;
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT,{acceptNode(node){
  if(node.nodeType===Node.ELEMENT_NODE){
   if(node.tagName==='BR')return NodeFilter.FILTER_ACCEPT;
   return node.matches(QL_SKIP_SELECTOR)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_SKIP;
  }
  return NodeFilter.FILTER_ACCEPT;
 }});
 while(walker.nextNode()){
  const node=walker.currentNode;
  const isText=node.nodeType===Node.TEXT_NODE;
  const value=isText?(node.nodeValue||''):'\n';
  if(!value)continue;
  if(isText){
   const block=node.parentElement?.closest(QL_BLOCK_SELECTOR)||root;
   // 不同段落之间补一个换行，避免把前一段的结尾和后一段的开头粘在一起。
   if(lastBlock&&block!==lastBlock&&text&&!/\s$/.test(text)&&!/^\s/.test(value))text+='\n';
   lastBlock=block;
  }
  infos.push({node,isText,start:text.length,end:text.length+value.length});
  text+=value;
 }
 return {text,infos};
}
// 这条消息里所有“还没被替换”的位置：原文里的 image###…###，以及智绘姬抢先替换出来的按钮。按文档顺序返回。
function qlFindMarkerSlots(host){
 const {text,infos}=qlCollectLogicalText(host);
 const slots=[];
 const re=new RegExp(QL_MARKER_SRC,'g');let m;
 while((m=re.exec(text))!==null){
  const s=m.index,e=m.index+m[0].length;
  const covered=infos.filter(info=>s<info.end&&e>info.start);
  if(!covered.length)continue;
  slots.push({kind:'text',prompt:qlNormalizePrompt(m[1]),start:s,end:e,covered,anchor:covered[0].node});
 }
 slots.sort((a,b)=>{
  if(a.anchor===b.anchor)return 0;
  const pos=a.anchor.compareDocumentPosition(b.anchor);
  return pos&Node.DOCUMENT_POSITION_FOLLOWING?-1:1;
 });
 return slots;
}
// 结构固定为“左装饰线 + 标签正文 + 右装饰线”三段，不同相册风格靠 CSS 决定装饰线显示不显示、
// 标签正文长什么样——这样换相册风格时只要重新套 class 就行，不用重建 DOM 结构。
function qlMakeTitleBadge(title,styleOverride){
 const wrap=document.createElement('span');
 const lineL=document.createElement('span');lineL.className='ql-chat-image-title-line ql-chat-image-title-line-l';
 const label=document.createElement('span');label.className='ql-chat-image-title-label';label.textContent=title;
 const lineR=document.createElement('span');lineR.className='ql-chat-image-title-line ql-chat-image-title-line-r';
 wrap.append(lineL,label,lineR);
 applyChatAlbumTitleStyle(wrap,styleOverride||cfg().chatAlbumStyle||'follow');
 applyChatTheme(wrap);
 return wrap;
}
// 把消息里的 title###标题文字### 原地换成一个带主题配色的小标签，逻辑跟 image###…### 完全一样：
// 跨节点拼出“逻辑文本”再用 Range 原位替换，标签换完之后原文里就不会再留下这段标记。
function qlRenderTitleBadges(host){
 if(!host||isHostBeingEdited(host))return;
 const {text,infos}=qlCollectLogicalText(host);
 const re=new RegExp(QL_TITLE_MARKER_SRC,'g');
 const slots=[];let m;
 while((m=re.exec(text))!==null){
  const s=m.index,e=m.index+m[0].length;
  const covered=infos.filter(info=>s<info.end&&e>info.start);
  if(!covered.length)continue;
  slots.push({start:s,end:e,covered,title:String(m[1]||'').replace(/\s+/g,' ').trim()});
 }
 if(!slots.length)return;
 for(let i=slots.length-1;i>=0;i--){
  const slot=slots[i];
  const range=document.createRange();
  const first=slot.covered[0],last=slot.covered[slot.covered.length-1];
  try{
   if(first.isText)range.setStart(first.node,slot.start-first.start);else range.setStartBefore(first.node);
   if(last.isText)range.setEnd(last.node,slot.end-last.start);else range.setEndAfter(last.node);
  }catch(error){console.warn('[拾帧 Lite] 标题标记范围异常，已跳过',error);continue;}
  range.deleteContents();
  if(slot.title)range.insertNode(qlMakeTitleBadge(slot.title));
 }
}
// 彩蛋聊天室：世界书用 eggroom###…### / eggmsg###…### / eggend### 这种纯文字口令输出（同样是
// 吸取 <img-title> 的教训，不用尖括号标签，免得被酒馆当 HTML 吃掉）。一条消息里只会有一份
// eggroom + 若干条 eggmsg + 一个 eggend，字段之间用 | 分隔：
//   eggroom###群聊名字|人数|群主|解说员|解说员吐槽###
//   eggmsg###left|说话人|对话内容###（side 只认 left/right，其余一律按 left 处理）
//   eggend###
// 根据名字生成一个固定的头像兜底颜色（同名字每次颜色都一样），还没做头像上传，先用这个占位。
function qlEggAvatarColor(name){
 const str=String(name||'');let hash=0;
 for(let i=0;i<str.length;i++)hash=(hash*31+str.charCodeAt(i))>>>0;
 return 'hsl('+(hash%360)+',46%,55%)';
}
// 头像库：按"说话人名字文本"精确匹配复用（跟用户确认过，不绑定角色卡——同一个角色如果在
// 不同彩蛋里用了不同称呼，要分别传）。存在 cfg().eggAvatars[名字]=dataURL，跟收藏数据分开存，
// 不会因为收藏记录被清理/移出小剧场就跟着丢。没传过的名字继续用"首字+哈希配色"占位，
// 跟之前的行为完全一样。存的就是裁好的正方形成品图(调整弹窗里拖/缩/点方向按钮选好取景范围
// 后，点"确定"时已经用 canvas 烤成一张裁好的图)，显示的地方不用再算什么缩放/偏移，直接
// object-fit:cover 铺满就行，跟角色词条头像、相册封面走的是同一个"存成品图"思路。
function qlEggAvatarUrlFor(name){
 const key=String(name||'').trim();
 if(!key)return '';
 const raw=cfg().eggAvatars?.[key];
 if(!raw)return '';
 if(typeof raw==='string')return raw;
 if(raw&&typeof raw==='object'&&raw.url)return String(raw.url);// 兼容中间版本存过的 {url,...} 格式
 return '';
}
function qlPaintEggAvatar(el,name){
 const key=String(name||'').trim();
 const url=qlEggAvatarUrlFor(key);
 el.innerHTML='';
 if(url){
  el.style.background='none';
  el.textContent='';
  const img=document.createElement('img');
  img.src=url;img.draggable=false;img.alt='';
  el.append(img);
 }else{
  el.style.background=qlEggAvatarColor(key);
  el.textContent=key.charAt(0)||'?';
 }
}
// 同一个名字可能同时出现在好几个地方（当前展开的聊天室、情报抽屉、小剧场里好几张卡片……），
// 传完一张头像要让所有这些地方立刻跟着换，不用用户自己一个个重新展开才看到。
function qlRepaintEggAvatars(name){
 const key=String(name||'').trim();if(!key)return;
 document.querySelectorAll('.ql-egg-avatar[data-ql-egg-avatar-name="'+CSS.escape(key)+'"]').forEach(el=>qlPaintEggAvatar(el,key));
}
function qlSaveEggAvatar(name,dataUrl){
 const key=String(name||'').trim();if(!key)return;
 const s=cfg();if(!s.eggAvatars)s.eggAvatars={};s.eggAvatars[key]=dataUrl;save();
 qlRepaintEggAvatars(key);
 const lib=document.querySelector('#ql-egg-avatar-lib');
 if(lib&&!lib.hidden)renderEggAvatarLibrary();
}
// 头像裁切/缩放调整弹窗——用户要求直接照搬「拾帧相册」封面取景那一套已经验证过能用的逻辑
// (搜 openCropForSource/updateCropPreview 能看到原版)，不是另起一套新算法：
// 图片用 position:absolute 的 left/top(像素)摆在固定大小的取景框里，缩放先算出"刚好铺满
// 取景框"的基准比例(Math.max(框宽/原图宽,框高/原图高))，再乘缩放滑条的值；左右/上下两个
// 0~100 的滑条，换算成 left/top = -(图片比取景框多出来的那部分) * 滑条值/100。拖动直接改
// left/top 再反推滑条值，方向按钮则是改滑条值再重新算 left/top——两者共用同一套
// updatePreview，不会出现"拖动和按钮各算各的"而对不上的问题。确定时按同样的比例在 canvas
// 上画一刀，存的是裁好的成品图，别处显示不用再算一遍。
function qlOpenEggAvatarEditor(name,dataUrl){
 return new Promise(resolve=>{
  const dlg=document.createElement('dialog');dlg.className='ql-egg-avatar-editor';
  const title=document.createElement('p');title.textContent='调整「'+name+'」的头像显示范围——拖动图片挪位置，下面滑条缩放/左右/上下';
  const viewport=document.createElement('div');viewport.className='ql-egg-avatar-editor-viewport';
  const img=document.createElement('img');img.alt='';img.draggable=false;
  viewport.append(img);
  const mkSliderRow=(labelText,min,max,step,value)=>{
   const row=document.createElement('div');row.className='ql-row';
   const label=document.createElement('label');label.textContent=labelText;
   const input=document.createElement('input');input.type='range';input.min=min;input.max=max;input.step=step;input.value=value;
   row.append(label,input);
   return{row,input};
  };
  const zoomS=mkSliderRow('缩放','1','3','.01','1');
  const xS=mkSliderRow('左右','0','100','1','50');
  const yS=mkSliderRow('上下','0','100','1','50');
  const actions=document.createElement('div');actions.className='ql-row ql-egg-avatar-editor-actions';
  const cancelBtn=document.createElement('button');cancelBtn.type='button';cancelBtn.className='menu_button';cancelBtn.textContent='取消';
  const okBtn=document.createElement('button');okBtn.type='button';okBtn.className='menu_button';okBtn.textContent='确定';
  actions.append(cancelBtn,okBtn);
  dlg.append(title,viewport,zoomS.row,xS.row,yS.row,actions);
  document.body.append(dlg);
  let naturalW=0,naturalH=0,ready=false;
  const updatePreview=()=>{
   if(!ready||!viewport.clientWidth||!viewport.clientHeight)return;
   const scale=Math.max(viewport.clientWidth/naturalW,viewport.clientHeight/naturalH)*Number(zoomS.input.value||1);
   const w=naturalW*scale,h=naturalH*scale;
   img.style.width=w+'px';img.style.height=h+'px';
   const maxX=Math.max(0,w-viewport.clientWidth),maxY=Math.max(0,h-viewport.clientHeight);
   img.style.left=(-maxX*Number(xS.input.value||50)/100)+'px';
   img.style.top=(-maxY*Number(yS.input.value||50)/100)+'px';
  };
  const src=new Image();
  src.onload=()=>{
   naturalW=src.naturalWidth;naturalH=src.naturalHeight;
   if(!naturalW||!naturalH){status('图片读取失败，请换一张。');close(null);return;}
   ready=true;img.src=dataUrl;
   requestAnimationFrame(updatePreview);
  };
  src.onerror=()=>{status('图片读取失败，请换一张。');close(null);};
  src.src=dataUrl;
  [zoomS.input,xS.input,yS.input].forEach(input=>input.addEventListener('input',updatePreview));
  let dragPoint=null;
  viewport.addEventListener('pointerdown',event=>{if(!img.src)return;dragPoint={x:event.clientX,y:event.clientY,left:parseFloat(img.style.left)||0,top:parseFloat(img.style.top)||0};try{viewport.setPointerCapture(event.pointerId);}catch(error){}});
  viewport.addEventListener('pointermove',event=>{
   if(!dragPoint)return;
   const maxX=Math.max(0,img.offsetWidth-viewport.clientWidth),maxY=Math.max(0,img.offsetHeight-viewport.clientHeight);
   const newLeft=Math.max(-maxX,Math.min(0,dragPoint.left+event.clientX-dragPoint.x));
   const newTop=Math.max(-maxY,Math.min(0,dragPoint.top+event.clientY-dragPoint.y));
   img.style.left=newLeft+'px';img.style.top=newTop+'px';
   if(maxX)xS.input.value=String(Math.round(-newLeft/maxX*100));
   if(maxY)yS.input.value=String(Math.round(-newTop/maxY*100));
  });
  ['pointerup','pointercancel','lostpointercapture'].forEach(n=>viewport.addEventListener(n,()=>{dragPoint=null;}));
  const close=result=>{try{if(dlg.open)dlg.close();}catch(error){}dlg.remove();resolve(result);};
  cancelBtn.addEventListener('click',()=>close(null));
  okBtn.addEventListener('click',()=>{
   if(!ready){close(null);return;}
   const outSize=240;
   const scale=Math.max(outSize/naturalW,outSize/naturalH)*Number(zoomS.input.value||1);
   const sw=outSize/scale,sh=outSize/scale;
   const maxSX=Math.max(0,naturalW-sw),maxSY=Math.max(0,naturalH-sh);
   const sx=maxSX*Number(xS.input.value||50)/100,sy=maxSY*Number(yS.input.value||50)/100;
   const canvas=document.createElement('canvas');canvas.width=outSize;canvas.height=outSize;
   const context=canvas.getContext('2d');
   if(!context){status('无法处理这张图片，请换一张。');return;}
   context.drawImage(src,sx,sy,sw,sh,0,0,outSize,outSize);
   try{close(canvas.toDataURL('image/jpeg',.9));}catch(error){status('头像保存失败，图片可能过大，请换一张。');}
  });
  dlg.addEventListener('click',event=>{if(event.target===dlg)close(null);});
  dlg.addEventListener('cancel',event=>{event.preventDefault();close(null);});
  if(typeof dlg.showModal==='function')dlg.showModal();else dlg.setAttribute('open','');
 });
}
async function qlUploadEggAvatar(name){
 const key=String(name||'').trim();
 if(!key)return;
 const input=document.createElement('input');input.type='file';input.accept='image/*';
 input.addEventListener('change',async()=>{
  const file=input.files?.[0];
  if(!file)return;
  try{
   const dataUrl=await qlReadFileDataUrl(file);
   const result=await qlOpenEggAvatarEditor(key,dataUrl);
   if(!result)return;
   qlSaveEggAvatar(key,result);
   status('已更新「'+key+'」的头像。');
  }catch(error){status('读取图片失败：'+(error?.message||error));}
 });
 input.click();
}
async function qlAdjustEggAvatar(name){
 const key=String(name||'').trim();
 const url=qlEggAvatarUrlFor(key);
 if(!url)return;
 const result=await qlOpenEggAvatarEditor(key,url);
 if(!result)return;
 qlSaveEggAvatar(key,result);
}
function qlResetEggAvatar(name){
 const key=String(name||'').trim();if(!key)return;
 const s=cfg();if(s.eggAvatars)delete s.eggAvatars[key];save();
 qlRepaintEggAvatars(key);
}
function qlMakeEggAvatar(name){
 const key=String(name||'').trim();
 const el=document.createElement('span');
 el.className='ql-egg-avatar';
 if(key){
  el.dataset.qlEggAvatarName=key;
  el.title='点击上传/更换头像';
  el.style.cursor='pointer';
  el.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();qlUploadEggAvatar(key);});
 }
 qlPaintEggAvatar(el,key);
 return el;
}
// 名字来源有三路：①当前这个聊天里正文消息本身输出过的彩蛋聊天室——不管收没收藏进相册，
// 只要正文出现过就算，直接拿 qlParseEggBlocks 扫一遍 ctx.chat 里每条消息的原文；②所有收藏
// 记录里存的彩蛋快照(跨聊天也认，收藏之后换了别的聊天也还能管理)；③用户在头像库里手动
// 加的名字(cfg().eggAvatarManualNames，给还没出现过、想提前传头像的角色用)。
// 头像库里点过"删除"的名字记进 cfg().eggAvatarHiddenNames——这三路哪怕又扫到，也不会再
// 出现在列表里；"删除"在这里的意思是"别再让我在这个列表里看到它"，不是真的清空所有痕迹，
// 之后想要回来，在下面"添加名字"里把同样的名字再输一遍就行(会自动从隐藏名单里摘掉)。
function qlCollectEggSpeakerNames(){
 const names=new Set();
 const s=cfg();
 const ctx=getContext()||{};
 for(const msg of ctx.chat||[]){
  if(typeof msg?.mes!=='string'||!msg.mes)continue;
  for(const block of qlParseEggBlocks(msg.mes)){
   if(block?.room?.narrator)names.add(String(block.room.narrator).trim());
   for(const m of block.messages||[])if(m?.speaker)names.add(String(m.speaker).trim());
  }
 }
 for(const r of s.records||[]){
  if(!Array.isArray(r?.eggBlocks))continue;
  for(const block of r.eggBlocks){
   if(block?.room?.narrator)names.add(String(block.room.narrator).trim());
   for(const m of block.messages||[])if(m?.speaker)names.add(String(m.speaker).trim());
  }
 }
 for(const k of Object.keys(s.eggAvatars||{}))if(k)names.add(k);
 for(const n of s.eggAvatarManualNames||[])if(n)names.add(String(n).trim());
 names.delete('');
 const hidden=new Set((s.eggAvatarHiddenNames||[]).map(n=>String(n).trim()));
 return [...names].filter(n=>!hidden.has(n)).sort((a,b)=>a.localeCompare(b,'zh'));
}
function qlAddEggAvatarName(name){
 const key=String(name||'').trim();if(!key)return;
 const s=cfg();
 if(!Array.isArray(s.eggAvatarManualNames))s.eggAvatarManualNames=[];
 if(!s.eggAvatarManualNames.includes(key))s.eggAvatarManualNames.push(key);
 if(Array.isArray(s.eggAvatarHiddenNames))s.eggAvatarHiddenNames=s.eggAvatarHiddenNames.filter(n=>String(n).trim()!==key);
 save();
}
function qlDeleteEggAvatarName(name){
 const key=String(name||'').trim();if(!key)return;
 const s=cfg();
 if(s.eggAvatars)delete s.eggAvatars[key];
 if(Array.isArray(s.eggAvatarManualNames))s.eggAvatarManualNames=s.eggAvatarManualNames.filter(n=>String(n).trim()!==key);
 if(!Array.isArray(s.eggAvatarHiddenNames))s.eggAvatarHiddenNames=[];
 if(!s.eggAvatarHiddenNames.includes(key))s.eggAvatarHiddenNames.push(key);
 save();
 qlRepaintEggAvatars(key);
}
function renderEggAvatarLibrary(){
 const host=document.querySelector('#ql-egg-avatar-lib');
 if(!host)return;
 host.innerHTML='';
 const addRow=document.createElement('div');addRow.className='ql-egg-avatar-lib-add-row';
 const addInput=document.createElement('input');addInput.type='text';addInput.placeholder='手动添加一个名字（比如还没出现过的角色）';
 const addBtn=document.createElement('button');addBtn.type='button';addBtn.className='menu_button';addBtn.textContent='添加';
 const doAdd=()=>{const v=addInput.value.trim();if(!v)return;qlAddEggAvatarName(v);addInput.value='';renderEggAvatarLibrary();};
 addBtn.addEventListener('click',doAdd);
 addInput.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();doAdd();}});
 addRow.append(addInput,addBtn);
 host.append(addRow);
 const names=qlCollectEggSpeakerNames();
 if(!names.length){
  const empty=document.createElement('p');empty.className='ql-muted';
  empty.textContent='还没有彩蛋聊天室里出现过的说话人名字。正文出现过、或者收藏过带聊天室的彩蛋之后，这里会自动列出名字；也可以在上面手动添加。';
  host.append(empty);
  return;
 }
 names.forEach(name=>{
  const row=document.createElement('div');row.className='ql-egg-avatar-lib-row';
  const label=document.createElement('span');label.className='ql-egg-avatar-lib-name';label.textContent=name;
  row.append(qlMakeEggAvatar(name),label);
  if(qlEggAvatarUrlFor(name)){
   const adjustBtn=document.createElement('button');adjustBtn.type='button';adjustBtn.className='menu_button ql-egg-avatar-lib-adjust';adjustBtn.textContent='调整';
   adjustBtn.addEventListener('click',()=>qlAdjustEggAvatar(name));
   const resetBtn=document.createElement('button');resetBtn.type='button';resetBtn.className='menu_button ql-egg-avatar-lib-reset';resetBtn.textContent='恢复默认';
   resetBtn.addEventListener('click',()=>{qlResetEggAvatar(name);renderEggAvatarLibrary();});
   row.append(adjustBtn,resetBtn);
  }
  const deleteBtn=document.createElement('button');deleteBtn.type='button';deleteBtn.className='menu_button ql-egg-avatar-lib-delete';deleteBtn.textContent='删除';
  deleteBtn.addEventListener('click',()=>{qlDeleteEggAvatarName(name);renderEggAvatarLibrary();status('已从头像库列表移除「'+name+'」；以后还想管理它，在上面"添加名字"里再输一遍名字就行。');});
  row.append(deleteBtn);
  host.append(row);
 });
}
function qlMakeEggInfoLine(label,value){
 const row=document.createElement('div');row.className='ql-egg-info-line';
 const b=document.createElement('b');b.textContent=label;
 const span=document.createElement('span');span.textContent=value||'—';
 row.append(b,span);
 return row;
}
// 整个聊天室只建一次 DOM：默认折叠只显示"进入聊天室"小按钮，点开后展开成面板，跟现有图片卡片
// 的折叠按钮是同一套思路（classList.toggle 一个 collapsed 类，CSS 负责切换显示哪一块）。
function qlBuildEggChat(room,messages,ordinal,infoOpen=false,styleOverride){
 const wrap=document.createElement('div');wrap.className='ql-egg-chat ql-egg-collapsed';
 // _qlEggLive：标记这个卡片是刚刚现建的、监听还“活着”。酒馆之外的东西（正则/前端美化框架等）
 // 把消息 HTML 重新序列化写回之后，这个 JS 属性不会跟着序列化留下来——扫描时看到 .ql-egg-chat
 // 却没有这个属性，就知道这是外观还在但监听已经丢了的“死卡片”，要原地重建。
 // qlEggOrdinal：这条消息里第几份聊天室（从 0 开始），用于死卡片重建时找回对应的 room/messages。
 wrap._qlEggLive=true;
 if(Number.isInteger(ordinal))wrap.dataset.qlEggOrdinal=String(ordinal);
 const trigger=document.createElement('button');trigger.type='button';trigger.className='ql-egg-chat-trigger';trigger.textContent='💬 进入聊天室';
 const panel=document.createElement('div');panel.className='ql-egg-chat-panel';
 const header=document.createElement('div');header.className='ql-egg-chat-header';
 const nameTag=document.createElement('span');nameTag.className='ql-egg-room-name';nameTag.textContent=room.roomName||'群聊';
 const countTag=document.createElement('span');countTag.className='ql-egg-room-count';countTag.textContent=room.count?room.count+'人':'';
 const infoBtn=document.createElement('button');infoBtn.type='button';infoBtn.className='ql-egg-info-toggle';infoBtn.setAttribute('aria-label','聊天室情报');
 infoBtn.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" width="13" height="13"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><line x1="12" y1="11" x2="12" y2="16.3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="7.4" r="1.15" fill="currentColor"/></svg>';
 const closeBtn=document.createElement('button');closeBtn.type='button';closeBtn.className='ql-egg-chat-close';closeBtn.setAttribute('aria-label','收起聊天室');closeBtn.textContent='×';
 header.append(nameTag,countTag,infoBtn,closeBtn);
 const drawer=document.createElement('div');drawer.className='ql-egg-info-drawer';drawer.hidden=!infoOpen;
 drawer.append(qlMakeEggInfoLine('群聊名称',room.roomName),qlMakeEggInfoLine('成员人数',room.count?room.count+' 人':''),qlMakeEggInfoLine('群主',room.owner));
 if(room.narrator){
  const divider=document.createElement('div');divider.className='ql-egg-divider';drawer.append(divider);
  const card=document.createElement('div');card.className='ql-egg-narrator-card';
  const main=document.createElement('div');main.className='ql-egg-narrator-main';
  const nm=document.createElement('div');nm.className='ql-egg-narrator-name';nm.textContent=room.narrator;
  const bubble=document.createElement('div');bubble.className='ql-egg-narrator-bubble';bubble.textContent=room.narratorDesc||'';
  main.append(nm,bubble);card.append(qlMakeEggAvatar(room.narrator),main);drawer.append(card);
 }
 const body=document.createElement('div');body.className='ql-egg-chat-body';
 const hint=document.createElement('div');hint.className='ql-egg-chat-hint';hint.textContent=messages.length?'点击查看对话 ▸':'（这次没有留下对话内容）';
 body.append(hint);
 panel.append(header,drawer,body);
 wrap.append(trigger,panel);
 let revealed=0;
 const revealNext=()=>{
  if(revealed>=messages.length)return;
  const msg=messages[revealed++];
  const row=document.createElement('div');row.className='ql-egg-msg ql-egg-msg-'+(msg.side==='right'?'right':'left');
  const main=document.createElement('div');main.className='ql-egg-msg-main';
  const nm=document.createElement('div');nm.className='ql-egg-msg-name';nm.textContent=msg.speaker||'';
  const bubble=document.createElement('div');bubble.className='ql-egg-msg-bubble';bubble.textContent=msg.text||'';
  main.append(nm,bubble);row.append(qlMakeEggAvatar(msg.speaker),main);
  body.insertBefore(row,hint);
  if(revealed>=messages.length)hint.textContent='— 到底了 —';
  // 之前一直设的是 body.scrollTop——但 body(.ql-egg-chat-body) 自己没有 overflow，不会单独
  // 产生滚动条，内容溢出的部分是靠外层 panel(.ql-egg-chat-panel，固定高度+overflow-y:auto)
  // 在滚。设 body.scrollTop 等于没设，这才是手动拖动屏幕才会往下、点击完全不会自动滚的真正原因
  // （之前"连续点击打断动画"只是误判，根本没滚动，当然不存在动画被打断）。改成滚真正的滚动容器
  // panel，每点一次都立刻跳到底部露出最新消息。
  requestAnimationFrame(()=>{panel.scrollTop=panel.scrollHeight;});
 };
 body.addEventListener('click',()=>revealNext());
 trigger.addEventListener('click',()=>wrap.classList.remove('ql-egg-collapsed'));
 closeBtn.addEventListener('click',()=>wrap.classList.add('ql-egg-collapsed'));
 infoBtn.setAttribute('aria-expanded',String(!!infoOpen));
 infoBtn.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();drawer.hidden=!drawer.hidden;wrap.dataset.qlEggInfoOpen=String(!drawer.hidden);infoBtn.setAttribute('aria-expanded',String(!drawer.hidden));});
 // 聊天室外观跟按钮/卡片一样绑定到相册样式：styleOverride 给已收藏快照用（保留收藏当时的样式，
 // 不随之后改动全局设置而变），不传时跟当前全局设置走（跟正文里按钮/卡片的实时渲染逻辑一致）。
 applyChatAlbumStyle(wrap,styleOverride!==undefined?styleOverride:(cfg().chatAlbumStyle||'follow'));
 applyChatTheme(wrap);
 return wrap;
}
// 把 message.mes 原文里所有 eggroom###…### 到 eggend### 的区块，按出现顺序整理成数组；
// 一条消息完全可能带不止一份聊天室（比如一条消息里发生了两段对话），每份都按顺序编号(ordinal)，
// 编号用来在"外观还在但 JS 监听丢了"的死卡片上找回对应的 room/messages 原地重建。
function qlParseEggBlocks(mesText){
 const blocks=[];
 if(typeof mesText!=='string'||!mesText)return blocks;
 const re=/eggroom###([\s\S]*?)###|eggmsg###([\s\S]*?)###|eggend###/g;
 let m,room=null,messages=[];
 while((m=re.exec(mesText))!==null){
  if(m[1]!==undefined){
   if(room)blocks.push({room,messages}); // 上一份没等到 eggend 就被新的 eggroom 打断，尽量不丢内容
   const parts=m[1].split('|');
   room={roomName:(parts[0]||'').trim(),count:(parts[1]||'').trim(),owner:(parts[2]||'').trim(),narrator:(parts[3]||'').trim(),narratorDesc:(parts[4]||'').trim()};
   messages=[];
  }else if(m[2]!==undefined){
   if(!room)continue;
   const parts=m[2].split('|');
   messages.push({side:(parts[0]||'').trim()==='right'?'right':'left',speaker:(parts[1]||'').trim(),text:(parts[2]||'').trim()});
  }else if(room){
   blocks.push({room,messages});room=null;messages=[];
  }
 }
 if(room)blocks.push({room,messages}); // 容错：缺了 eggend 收尾也不丢
 return blocks;
}
// 收藏图片到相册时，如果这条消息里还带着 title###…### 标题和/或 eggroom###…### 聊天室，
// 把当时的标题文字和聊天室数据一起拍个快照存下来——小剧场页面靠这份快照回看，不依赖正文，
// 哪怕之后这条消息被重 Roll 掉、标记文字都被换成别的内容，快照也不会跟着变。
// 一条消息可能不止一张图（不止一个 image###…### 标记，对应不止一段"标题+聊天室"）；
// 早期版本不分青红皂白地拿整条消息里的第一个标题和全部聊天室，结果同一条消息里有两个
// 彩蛋时，收藏其中一张图会把标题弄混、把另一段聊天室也一起搬过来。
// 现在按 taskKey 算出这张图是消息里第几个 image### 标记（ord），分别圈出"属于这张图的标题范围"
// 和"属于这张图的聊天室范围"：
// ·标题范围：先在"上一张图片结束"到"这张图片开始"之间找（且一旦碰到上一张图自己的 eggend### 收尾
//  就不再继续往前，避免把上一张图自己的聊天室误当成这张图的标题）；标题也可能写在图片标记之后、
//  聊天室之前（image### 先于 title###），找不到再退而找这个位置。
// ·聊天室范围：这张图片标记结束之后，到下一张图片标记开始之前——这段天然就是这张图自己的聊天室，
//  不会跟上一张/下一张图片的聊天室混在一起。
function qlEggSnapshotForImageRecord(messageIndex,taskKey){
 try{
  const mesText=getContext()?.chat?.[Number(messageIndex)]?.mes;
  if(typeof mesText!=='string'||!mesText)return null;
  const allMarkers=markers(mesText);
  const ord=Number(String(taskKey||'').split(':edited:')[0].split(':').pop());
  if(!allMarkers.length||!Number.isInteger(ord)||!allMarkers[ord]){
   // 没能定位到这张图是第几个 image### 标记（兜底／旧数据）：退回旧行为，用整条消息。
   const titleMatch=mesText.match(new RegExp(QL_TITLE_MARKER_SRC));
   const title=titleMatch?String(titleMatch[1]||'').replace(/\s+/g,' ').trim():'';
   const eggBlocks=qlParseEggBlocks(mesText);
   if(!title&&!eggBlocks.length)return null;
   return {title:title||null,eggBlocks:eggBlocks.length?eggBlocks:null};
  }
  const cur=allMarkers[ord],prev=allMarkers[ord-1],next=allMarkers[ord+1];
  const lowerBound=prev?prev.index+prev.raw.length:0;
  const titleLookback=mesText.slice(lowerBound,cur.index);
  let titleZoneStart=lowerBound,lastEggendEnd=-1,em;
  const eggendRe=/eggend###/g;
  while((em=eggendRe.exec(titleLookback))!==null)lastEggendEnd=em.index+em[0].length;
  if(lastEggendEnd>=0)titleZoneStart=lowerBound+lastEggendEnd;
  const titleZoneBefore=mesText.slice(titleZoneStart,cur.index);
  const eggZoneStart=cur.index+cur.raw.length;
  const eggZoneEnd=next?next.index:mesText.length;
  const eggZone=eggZoneEnd>eggZoneStart?mesText.slice(eggZoneStart,eggZoneEnd):'';
  let titleMatch=titleZoneBefore.match(new RegExp(QL_TITLE_MARKER_SRC));
  if(!titleMatch){
   const firstEggroom=eggZone.search(/eggroom###/);
   const titleZoneAfter=firstEggroom>=0?eggZone.slice(0,firstEggroom):eggZone;
   titleMatch=titleZoneAfter.match(new RegExp(QL_TITLE_MARKER_SRC));
  }
  if(!titleMatch&&!next){
   // 标题也可能写在聊天室 eggend### 收尾之后（当成这段剧情的结语字幕）；这种写法只有在
   // "这是消息里最后一张图"时才安全去找——如果后面还有下一张图，这段文字可能其实是属于
   // 下一张图自己、写在它前面的标题，不能连带吃进来。
   const lastEggendRe=/eggend###/g;let lastEnd=-1,em2;
   while((em2=lastEggendRe.exec(eggZone))!==null)lastEnd=em2.index+em2[0].length;
   if(lastEnd>=0)titleMatch=eggZone.slice(lastEnd).match(new RegExp(QL_TITLE_MARKER_SRC));
  }
  const title=titleMatch?String(titleMatch[1]||'').replace(/\s+/g,' ').trim():'';
  const eggBlocks=qlParseEggBlocks(eggZone);
  if(!title&&!eggBlocks.length)return null;
  return {title:title||null,eggBlocks:eggBlocks.length?eggBlocks:null};
 }catch(error){return null;}
}
// 把消息里 eggroom###…### 到 eggend### 之间的一整段原地换成上面建好的聊天室卡片；跟 image###…###
// 一样用 Range 原位替换，换完原文里就不会留下任何标记痕迹。
// 以前这里遇到第一份 eggend### 就 break 掉，一条消息里如果有两份聊天室，第二份会被直接忽略——
// 靠“多扫几次、迟早轮到”去碰运气，而酒馆一旦把 .mes_text 从原文重新渲染一遍（比如点铅笔取消编辑），
// 两份又会一起变回未渲染状态，只有单次扫描能处理一份，导致第二份永远追不上。改成一次 while 循环
// 处理完消息里所有还没渲染的区块，不再只处理第一份。
function qlRenderEggChat(host,mesText){
 if(!host||isHostBeingEdited(host))return;
 const blocks=qlParseEggBlocks(mesText);
 if(!blocks.length)return;
 // 先找"死卡片"：外观还在（.ql-egg-chat 元素都在），但 _qlEggLive 这个运行时属性没了，
 // 说明监听被重新序列化冲掉了，按它记的编号从 message.mes 里找回对应的 room/messages 原地换新。
 host.querySelectorAll('.ql-egg-chat').forEach(el=>{
  if(el._qlEggLive===true)return;
  const ordinal=Number(el.dataset.qlEggOrdinal);
  const data=Number.isInteger(ordinal)?blocks[ordinal]:null;
  if(!data)return;
  el.replaceWith(qlBuildEggChat(data.room,data.messages,ordinal,el.dataset.qlEggInfoOpen==='true'));
 });
 // 再处理原文里还没被替换掉的区块：每轮处理一份，处理完 DOM 变了就重新拼一次逻辑文本接着找，
 // 直到原文里再也找不到未渲染的 eggroom###…### 为止，一条消息有几份就都能在这一次调用里处理完。
 let nextOrdinal=0;
 while(true){
  const {text,infos}=qlCollectLogicalText(host);
  const re=/eggroom###([\s\S]*?)###|eggmsg###([\s\S]*?)###|eggend###/g;
  let m,room=null,messages=[],start=-1,end=-1;
  while((m=re.exec(text))!==null){
   if(m[1]!==undefined){
    if(room)break;
    const parts=m[1].split('|');
    room={roomName:(parts[0]||'').trim(),count:(parts[1]||'').trim(),owner:(parts[2]||'').trim(),narrator:(parts[3]||'').trim(),narratorDesc:(parts[4]||'').trim()};
    start=m.index;end=m.index+m[0].length;
   }else if(m[2]!==undefined){
    if(!room)continue;
    const parts=m[2].split('|');
    messages.push({side:(parts[0]||'').trim()==='right'?'right':'left',speaker:(parts[1]||'').trim(),text:(parts[2]||'').trim()});
    end=m.index+m[0].length;
   }else{
    if(room)end=m.index+m[0].length;
    break;
   }
  }
  if(!room)break;
  const covered=infos.filter(info=>start<info.end&&end>info.start);
  if(!covered.length)break;
  const range=document.createRange();
  const first=covered[0],last=covered[covered.length-1];
  try{
   if(first.isText)range.setStart(first.node,start-first.start);else range.setStartBefore(first.node);
   if(last.isText)range.setEnd(last.node,end-last.start);else range.setEndAfter(last.node);
  }catch(error){console.warn('[拾帧 Lite] 聊天室标记范围异常，已跳过',error);break;}
  range.deleteContents();
  while(nextOrdinal<blocks.length&&host.querySelector('.ql-egg-chat[data-ql-egg-ordinal="'+nextOrdinal+'"]'))nextOrdinal++;
  range.insertNode(qlBuildEggChat(room,messages,nextOrdinal));
  nextOrdinal++;
 }
}
function qlEntryElements(host,entry){
 const button=host.querySelector('.ql-inline-image-trigger[data-ql-marker="'+CSS.escape(entry.markerKey)+'"]')||host.querySelector('.ql-inline-image-trigger[data-ql-trigger="'+CSS.escape(entry.taskKey)+'"]');
 const card=host.querySelector('.ql-chat-image[data-ql-task="'+CSS.escape(entry.taskKey)+'"]');
 return {button,card};
}
function qlMakeInlineButton(entry,prompt){
 const button=document.createElement('button');
 button.type='button';button.className='menu_button ql-inline-image-trigger';button.textContent='定格此刻';button.title='点击生成图片并收录到当前消息（包含当前画师串预设）';
 button.dataset.qlTrigger=entry?.taskKey||('marker-'+Date.now().toString(36));button.dataset.qlPrompt=prompt;
 // 稳定标识：只看“第几条消息的第几个标记”，不依赖 chatId 是否已就绪。
 if(entry&&entry.markerKey)button.dataset.qlMarker=entry.markerKey;
 applyChatAlbumButtonStyle(button,cfg().chatAlbumStyle||'follow');applyChatTheme(button);
 bindInlineTrigger(button,entry||{prompt,taskKey:button.dataset.qlTrigger,messageIndex:-1});
 return button;
}
// 同一个标记位置只留一个按钮；同一个任务只留一张“活的”图片卡片（候选图合并进保留的那张）。
function qlDedupe(host){
 const seenButtons=new Set();
 host.querySelectorAll('.ql-inline-image-trigger[data-ql-marker]').forEach(button=>{
  const key=button.dataset.qlMarker;
  if(seenButtons.has(key))button.remove();else seenButtons.add(key);
 });
 const keptCards=new Map();
 host.querySelectorAll('.ql-chat-image').forEach(card=>{
  const key=card.dataset.qlTask;
  if(!key||!card._qlCandidates)return;
  const kept=keptCards.get(key);
  if(!kept){keptCards.set(key,card);return;}
  for(const candidate of card._qlCandidates){if(!kept._qlCandidates.some(item=>item.url===candidate.url))kept._qlCandidates.push(candidate);}
  card.remove();kept._qlRender?.();
 });
}
// 把这条消息里还没替换的标记渲染成按钮。返回“已经被外部元素（如智绘姬已生成的图）覆盖”的标记集合，扫描不再为它们补按钮。
function qlRenderMarkers(host,entries){
 const covered=new Set();
 if(!host||isHostBeingEdited(host))return covered;
 qlDedupe(host);
 const present=new Set(entries.filter(entry=>{const el=qlEntryElements(host,entry);return el.button||el.card;}).map(entry=>entry.markerKey));
 const unused=entries.filter(entry=>!present.has(entry.markerKey));
 const slots=qlFindMarkerSlots(host);
 if(!slots.length)return covered;
 // 先按文档顺序把每个位置对应到某一条标记：优先同一条提示词，其次“只看字母数字”的模糊一致，最后按顺序。
 // 酒馆的 markdown 渲染会改写正文（*、_、~ 变斜体/删除线，引号变弯引号，-- 变破折号等），
 // 页面上看到的标记文字就和 message.mes 里的原文对不上；只要有一条被改写，这一条就渲染不成按钮。
 const fuzzy=v=>String(v||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
 const plan=[];
 for(const slot of slots){
  if(!slot.prompt){plan.push({slot,entry:null,insert:false});continue;}
  let idx=unused.findIndex(entry=>qlNormalizePrompt(entry.prompt)===slot.prompt);
  if(idx<0){const fk=fuzzy(slot.prompt);if(fk)idx=unused.findIndex(entry=>fuzzy(entry.prompt)===fk);}
  if(idx>=0){plan.push({slot,entry:unused.splice(idx,1)[0],insert:true,fromText:true});continue;}
  const fk2=fuzzy(slot.prompt);
  const dup=entries.find(entry=>qlNormalizePrompt(entry.prompt)===slot.prompt||(fk2&&fuzzy(entry.prompt)===fk2));
  // 已经有按钮的同一条提示词又出现了一份原文：只清掉原文，不再多贴一个按钮。
  if(dup){plan.push({slot,entry:dup,insert:false});continue;}
  // 仍对不上：留给下面按顺序兜底（只认和原文标记数量吻合的情况，避免误改状态栏模板里的 'image###'+tag+'###' 之类字符串）。
  plan.push({slot,entry:null,insert:false,orphan:true});
 }
 const orphans=plan.filter(p=>p.orphan);
 if(orphans.length&&orphans.length===unused.length){
  orphans.forEach((p,i)=>{p.entry=unused[i];p.insert=true;});
  unused.length=0;
 }
 // 从后往前改 DOM，前面的位置不会被后面的修改影响。
 for(let i=plan.length-1;i>=0;i--){
  const {slot,entry,insert}=plan[i];
  const range=document.createRange();
  const first=slot.covered[0],last=slot.covered[slot.covered.length-1];
  try{
   if(first.isText)range.setStart(first.node,slot.start-first.start);else range.setStartBefore(first.node);
   if(last.isText)range.setEnd(last.node,slot.end-last.start);else range.setEndAfter(last.node);
  }catch(error){console.warn('[拾帧 Lite] 标记范围异常，已跳过',error);continue;}
  range.deleteContents();
  if(insert&&entry)range.insertNode(qlMakeInlineButton(entry,entry.prompt||slot.prompt));
 }
 return covered;
}
let qlImageRequestQueue=Promise.resolve();
function qlNaiQualitySuffix(model,mode){
 const m=String(model||''),v5=/^nai-diffusion-5-/.test(m),v45=/^nai-diffusion-4-5-/.test(m),v4=/^nai-diffusion-4-/.test(m),furry=/furry-3$/i.test(m);
 if(mode==='off')return '';
 if(v5&&mode==='light')return 'very aesthetic, amazing quality, no text';
 if(v5)return 'very aesthetic, masterpiece, no text';
 if(v45&&m.endsWith('-curated'))return 'location, masterpiece, no text, -0.8::feet::, rating:general';
 if(v45)return 'location, very aesthetic, masterpiece, no text';
 if(v4&&m.endsWith('-curated'))return 'rating:general, amazing quality, very aesthetic, absurdres';
 if(v4)return 'no text, best quality, very aesthetic, absurdres';
 if(furry)return '{best quality}, {amazing quality}';
 if(/^nai-diffusion-3$/i.test(m))return 'best quality, amazing quality, very aesthetic, absurdres';
 return '';
}
// 条漫分镜台词 → NAI 官方 Text Rendering 语法（Text: "…"，每条之间空行分隔，
// 必须整段放在 base prompt 最末尾；官方文档写明只有 V5 支持中文画字，V4/V4.5/V3 只支持英文，
// 中文喂进去大概率画不出来，所以外层只在确认是 V5 模型时才会把这段塞进最终提示词）。
function qlBuildNaiTextBlock(panelTexts){
 const lines=(Array.isArray(panelTexts)?panelTexts:[]).map(t=>String(t||'').trim()).filter(Boolean);
 if(!lines.length)return '';
 const body=lines.map(t=>'Text: "'+t.replace(/"/g,'“').replace(/\n+/g,' ')+'"').join('\n\n');
 return 'text, english text, speech bubble\n'+body;
}
function qlNaiAppendQualityTags(prompt,model,mode){
 // 官网「Add Quality Tags」由服务端在 qualityToggle=true 时自动追加；这里只在 V5 轻量模式（服务端无此档位）手动追加，避免重复注入。
 const base=String(prompt||'').trim();
 if(mode!=='light'||!/^nai-diffusion-5-/.test(String(model||'')))return base;
 const suffix=qlNaiQualitySuffix(model,'light');
 const present=new Set(base.toLowerCase().split(/[,，]/).map(x=>x.trim()));
 const missing=suffix.split(/,\s*/).filter(tag=>!present.has(tag.toLowerCase()));
 return missing.length?[base,missing.join(', ')].filter(Boolean).join(', '):base;
}
function qlNaiQualityToggle(model,mode){
 mode=mode||'standard';
 if(mode==='off')return false;
 if(mode==='light'&&/^nai-diffusion-5-/.test(String(model||'')))return false;
 return true;
}
function qlAutoCoordX(i,n){
 const grid=[0.1,0.3,0.5,0.7,0.9];
 if(n<=1)return 0.5;
 if(n===2)return i===0?0.3:0.7;
 const raw=0.1+(0.8*i)/(n-1);
 return grid.reduce((a,b)=>Math.abs(b-raw)<Math.abs(a-raw)?b:a,0.5);
}
function qlWithExtraNeg(negative,c){const extra=String((c||cfg()).extraNegative||'').trim();if(!extra)return String(negative||'');const have=new Set(String(negative||'').split(/[,，]/).map(x=>x.trim().toLowerCase()).filter(Boolean));const add=extra.split(/[,，\n]/).map(x=>x.trim()).filter(x=>x&&!have.has(x.toLowerCase()));return [String(negative||'').trim().replace(/[,，]\s*$/,''),...add].filter(Boolean).join(', ');}
// 生图请求：每个请求一个 AbortController；排队里的和正在跑的都能一起取消；开始执行后超过上限秒数自动中止。
const qlActiveAborts=new Set();let qlCurSignal=null;
function qlCancelAllImages(){const n=qlActiveAborts.size;for(const ac of [...qlActiveAborts]){try{ac._qlWhy='cancel';ac.abort();}catch{}}return n;}
async function requestImage(prompt, negativeOverride, vibeItem=null, naiPromptData=null, edit=null, sizeOv='', extraTextBlock='', outfitRef=null){
 const ac=new AbortController();qlActiveAborts.add(ac);
 const queued=qlImageRequestQueue.then(async()=>{
  if(ac.signal.aborted)throw new Error('已取消');
  const sec=Number(cfg().requestTimeoutSec??180);let timer=null;
  if(Number.isFinite(sec)&&sec>0)timer=setTimeout(()=>{ac._qlWhy='timeout';ac.abort();},sec*1000);
  qlCurSignal=ac.signal;
  try{return await requestImageUnlocked(prompt,negativeOverride,vibeItem,naiPromptData,edit,sizeOv,extraTextBlock,outfitRef);}
  catch(e){if(ac.signal.aborted||e?.name==='AbortError')throw new Error(ac._qlWhy==='timeout'?'请求超时（超过 '+sec+' 秒没有返回），请检查网络后重试。':'已取消');throw e;}
  finally{clearTimeout(timer);qlActiveAborts.delete(ac);if(qlCurSignal===ac.signal)qlCurSignal=null;}
 });
 qlImageRequestQueue=queued.catch(()=>{});
 queued.catch(()=>{}).finally(()=>qlActiveAborts.delete(ac));
 return queued;
}
async function requestImageUnlocked(prompt, negativeOverride, vibeItem=null, naiPromptData=null, edit=null, sizeOv='', extraTextBlock='', outfitRef=null){
 const signal=qlCurSignal||undefined;
 const c=cfg();
 const ov=String(sizeOv||'').split('x').map(Number),ovOk=!edit&&ov.length===2&&ov.every(n=>Number.isFinite(n)&&n>0);
 let raw='',data=null,res;
 if(c.provider==='novelai'||c.provider==='novelai-thirdparty'){
  const naiModel=c.naiModel||'nai-diffusion-4-5-full';
  // 官网使用扩展内保存的 NovelAI Key；第三方使用服务商提供的 Key 与地址。
  const negative=qlWithExtraNeg(String(negativeOverride??c.negative??''),c);
  const isV4=/^nai-diffusion-(?:4(?:-|$)|5-)/i.test(naiModel);
  const isV5=/^nai-diffusion-5-/i.test(naiModel);
  const isV3=/^nai-diffusion-3(?:-|$)/i.test(naiModel);
  const width=edit?edit.width:(ovOk?ov[0]:(Number(c.naiWidth)||832));
  const height=edit?edit.height:(ovOk?ov[1]:(Number(c.naiHeight)||1216));
  // DDIM 只有 V3 模型支持；其它模型选了它就回退到 Euler Ancestral，避免接口报错。
  const sampler=(c.naiSampler==='ddim_v3'&&!isV3)?'k_euler_ancestral':(c.naiSampler||'k_euler_ancestral');
  // Variety+/Variety Booster：V5 不支持这个参数；V4.5 用 58，其余(V4/V3)用 19，按画面像素相对 832x1216 等比例换算。
  const varietySigma=c.naiVariety&&!isV5?Math.pow(width*height/(832*1216),.5)*(/^nai-diffusion-4-5-/i.test(naiModel)?58:19):null;
  const parameters={
   params_version:isV5?4:3,
   width,
   height,
   scale:Number(c.naiScale)||5,
   sampler,
   noise_schedule:c.naiScheduler||'karras',
   steps:Number(c.naiSteps)||28,
   n_samples:1,
   seed:Number(c.naiSeed)>=0?Math.min(2147483647,Math.floor(Number(c.naiSeed))):Math.floor(Math.random()*2147483647),
   negative_prompt:negative,
   ucPreset:Number.isInteger(Number(c.naiUcPreset))&&Number(c.naiUcPreset)>=0&&Number(c.naiUcPreset)<=4?Number(c.naiUcPreset):3,
   qualityToggle:qlNaiQualityToggle(naiModel,c.naiQualityMode),
   dynamic_thresholding:false,
   controlnet_strength:1,
   legacy:false,
   legacy_uc:false,
   add_original_image:true,
   cfg_rescale:Math.max(0,Math.min(1,Number(c.naiCfgRescale)||0)),
   skip_cfg_above_sigma:varietySigma,
   legacy_v3_extend:false,
   stream:'msgpack',
   reference_strength_multiple:[],
   normalize_reference_strength_multiple:c.naiNormalizeVibeStrengths!==false,
   use_coords:false
  };
  if(sampler==='k_euler_ancestral'){
   parameters.deliberate_euler_ancestral_bug=false;
   parameters.prefer_brownian=true;
  }
  if(isV3){
   parameters.sm=false;
   parameters.sm_dyn=false;
   parameters.reference_image_multiple=[];
   parameters.reference_information_extracted_multiple=[];
   parameters.prompt=qlNaiAppendQualityTags(prompt,naiModel,c.naiQualityMode||'standard');
  }else if(isV4){
   parameters.reference_image_multiple_cached=[];
   const structured= naiPromptData&&Array.isArray(naiPromptData.characters)&&naiPromptData.characters.length>0
    ?naiPromptData:null;
   let baseCaption=qlNaiAppendQualityTags(structured?String(structured.basePrompt||prompt):prompt,naiModel,c.naiQualityMode||'standard');
   if(extraTextBlock&&isV5)baseCaption=baseCaption+'\n'+extraTextBlock;
   // 自动站位（设置里可选，默认关）：两个及以上角色时，按出现顺序从左到右排开，坐标吸附到 NAI 的 5×5 网格（0.1/0.3/0.5/0.7/0.9）。
   const coordsOn=!!c.naiAutoCoords&&!!structured&&structured.characters.length>=2;
   const centerOf=i=>coordsOn?{x:qlAutoCoordX(i,structured.characters.length),y:0.5}:{x:0.5,y:0.5};
   if(coordsOn)parameters.use_coords=true;
   const characterCaptions=structured?structured.characters.map((character,i)=>({char_caption:String(character.prompt||''),centers:[centerOf(i)]})):[];
   parameters.characterPrompts=structured?structured.characters.map((character,i)=>({prompt:String(character.prompt||''),uc:'',center:centerOf(i),enabled:true})):[];
   parameters.v4_prompt={caption:{base_caption:baseCaption,char_captions:characterCaptions},use_coords:coordsOn,use_order:true};
   parameters.v4_negative_prompt={caption:{base_caption:negative,char_captions:characterCaptions.map((x,i)=>({char_caption:'',centers:[centerOf(i)]}))},legacy_uc:false};
  }else{
   parameters.prompt=qlNaiAppendQualityTags(prompt,naiModel,c.naiQualityMode||'standard');
  }
  if(vibeItem){
   const rawStrengthOverride=vibeItem._qlStrengthOverride;
   const hasStrengthOverride=rawStrengthOverride!==undefined&&rawStrengthOverride!==null&&rawStrengthOverride!==''&&Number.isFinite(Number(rawStrengthOverride));
   if(/^nai-diffusion-5-full$/i.test(naiModel))throw new Error('NovelAI V5 Full（5F）不支持 Vibe；请切换到 V5 Curated、V4/V4.5 或 V3 模型，或先取消当前 Vibe。');
   const vibes=Array.isArray(vibeItem.entries)
    ?vibeItem.entries.map(item=>{const source=item.raw?{...item.raw,image:item.image||item.raw.image||''}:item;const extracted=extractUsableVibe(source,naiModel);const hasModelMap=JSON.stringify(source).includes('"encodings"');const image=extracted?.image||(!hasModelMap&&typeof item.image==='string'&&item.image.trim()?String(item.image).trim().replace(/^data:(?:application\/octet-stream|image\/[^;]+);base64,/i,'').replace(/\s+/g,''):'');return image?{image,strength:hasStrengthOverride?Number(rawStrengthOverride):Number(item.strength??extracted?.strength??0.6),informationExtracted:Number(item.informationExtracted??extracted?.informationExtracted??1)}:null;}).filter(Boolean)
    :(()=>{const one=extractUsableVibe(vibeItem.raw||vibeItem,naiModel);return one?[{...one,...(hasStrengthOverride?{strength:Number(rawStrengthOverride)}:{})}]:[];})();
   if(!vibes.length)throw new Error('这个 Vibe 组没有识别到可发送的编码。请重新导入包含 encoding 数据的 .naiv4vibe / bundle 或智绘姬导出 JSON；普通预览图不能替代编码。');
   if(vibes.length>16)throw new Error('NovelAI 单次最多使用 16 条 Vibe 参考，请先删除多余条目。');
   if(vibes.some(v=>!Number.isFinite(v.strength)||v.strength<0||v.strength>1||!Number.isFinite(v.informationExtracted)||v.informationExtracted<0||v.informationExtracted>1))throw new Error('Vibe 强度与 Information Extracted 必须在 0 到 1 之间。');
   parameters.reference_strength_multiple=vibes.map(v=>v.strength);
   parameters.normalize_reference_strength_multiple=c.naiNormalizeVibeStrengths!==false;
   if(isV3){
    parameters.reference_image_multiple=vibes.map(v=>v.image);
    parameters.reference_information_extracted_multiple=vibes.map(v=>v.informationExtracted);
   }else if(isV4){
    parameters.reference_image_multiple_cached=vibes.map(v=>({cache_secret_key:(crypto.randomUUID?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,ch=>{const n=Math.random()*16|0;return(ch==='x'?n:(n&3|8)).toString(16);})),data:v.image}));
   }else{
    throw new Error('当前 NovelAI 模型不支持 Vibe Transfer，请切换到 V3、V4/V4.5 或受支持的 V5 模型。');
   }
  }
  // 精准参考（NAI V5 Precise Reference：角色/画风/角色+画风/服装）：上传一张图，模型照抄图里指定的那部分，
  // 不用靠文字描述。字段名对照 NAI 官方 journal 文章 + 第三方客户端抓包记录核实过：
  // director_reference_descriptions/information_extracted/strength_values/secondary_strength_values/images
  // 五个同长度数组一一对应。V5 没有 Fidelity 滑条，固定按 fidelity=1 发送，所以 secondary_strength 恒为 0。
  // 简单版单次只支持一张参考图（不像 Vibe 那样能叠多条），且只用于纯文字生图，不和工坊的图生图/局部重绘
  // 叠加（官方说法是 V5 Inpainting 暂不支持 Precise Reference）。每张参考图固定额外消耗 5 Anlas，
  // 不算在 Opus 订阅"免费生成"的额度(Usage Limit)里，是直接从订阅 Anlas / 付费 Anlas 扣的。
  if(outfitRef&&outfitRef.image){
   if(!isV5)throw new Error('精准参考（Precise Reference）目前只支持 V5 模型。');
   if(edit)throw new Error('精准参考暂不支持和图生图/局部重绘一起用，请先清空参考图，或退出工坊编辑状态。');
   const strength=Math.max(1,Math.min(5,Number(outfitRef.strength)||3));
   parameters.director_reference_descriptions=[{caption:{base_caption:outfitRef.refType||'costume',char_captions:[]},legacy_uc:false}];
   parameters.director_reference_information_extracted=[1];
   parameters.director_reference_strength_values=[strength];
   parameters.director_reference_secondary_strength_values=[0];
   parameters.director_reference_images=[outfitRef.image];
  }
  const third=c.provider==='novelai-thirdparty';
  const naiKey=third?(c.naiThirdKey||''):(c.naiApiKey||'');
  if(!naiKey)throw new Error(third?'请先填写 NAI 第三方 API Key。':'请先填写 NovelAI 官网 Key。');
  const base=third?String(c.naiThirdEndpoint||'').replace(/\/$/,''):'https://image.novelai.net';
  if(third&&!base)throw new Error('请先填写 NAI 第三方 API 地址。');
  const endpoint=/\/ai\/generate-image$/i.test(base)?base:base+'/ai/generate-image';
  const requestPrompt=qlNaiAppendQualityTags(isV4&&naiPromptData&&Array.isArray(naiPromptData.characters)&&naiPromptData.characters.length>0
   ?String(naiPromptData.basePrompt||prompt):prompt,naiModel,c.naiQualityMode||'standard');
  if(edit){
   parameters.image=edit.image;
   parameters.strength=Math.max(0.01,Math.min(0.99,Number(edit.strength)||0.7));
   parameters.noise=Math.max(0,Math.min(0.99,Number(edit.noise)||0));
   parameters.extra_noise_seed=Number.isFinite(edit.seed)?edit.seed:Math.floor(Math.random()*2147483647);
   if(Number.isFinite(edit.seed))parameters.seed=edit.seed;
   if(edit.mode==='inpaint'){parameters.mask=edit.mask;parameters.add_original_image=true;parameters.inpaintImg2ImgStrength=1;}
  }
  const editInpaint=!!edit&&edit.mode==='inpaint';
  const requestModel=editInpaint&&!/-inpainting$/i.test(naiModel)?naiModel+'-inpainting':naiModel;
  const requestBody={input:requestPrompt,model:requestModel,action:edit?(editInpaint?'infill':'img2img'):'generate',parameters,use_new_shared_trial:true};
  res=await fetch(endpoint,{method:'POST',signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+naiKey},body:JSON.stringify(requestBody)});
  if(!res.ok){raw=await res.text();throw new Error('NovelAI 请求失败（HTTP '+res.status+'）：'+raw.slice(0,240));}
  let buffer;
  try{
   buffer=await res.arrayBuffer();
  }catch(error){
   throw new Error('读取 NovelAI 图片响应失败：'+(error?.message||String(error))+'。请检查网络、跨域代理或接口是否提前关闭连接。');
  }
  let value='';
  try{
   const view=new DataView(buffer);
   const u8=new Uint8Array(buffer);
   let eocd=-1;
   const min=Math.max(0,view.byteLength-65557);
   for(let i=view.byteLength-22;i>=min;i--){
    if(view.getUint32(i,true)===0x06054b50){eocd=i;break;}
   }
   if(eocd<0)throw new Error('响应不是有效 ZIP（未找到中央目录结束记录）');
   const entries=view.getUint16(eocd+10,true);
   let offset=view.getUint32(eocd+16,true);
   for(let n=0;n<entries && offset+46<=view.byteLength;n++){
    if(view.getUint32(offset,true)!==0x02014b50)throw new Error('ZIP 中央目录结构无效');
    const method=view.getUint16(offset+10,true);
    const compressed=view.getUint32(offset+20,true);
    const nameLen=view.getUint16(offset+28,true);
    const extraLen=view.getUint16(offset+30,true);
    const commentLen=view.getUint16(offset+32,true);
    const localOffset=view.getUint32(offset+42,true);
    if(offset+46+nameLen+extraLen+commentLen>view.byteLength)throw new Error('ZIP 中央目录长度越界');
    const name=new TextDecoder().decode(u8.subarray(offset+46,offset+46+nameLen));
    if(/\.(png|jpe?g|webp)$/i.test(name)){
     if(localOffset+30>view.byteLength||view.getUint32(localOffset,true)!==0x04034b50)throw new Error('图片文件头无效');
     const localNameLen=view.getUint16(localOffset+26,true);
     const localExtraLen=view.getUint16(localOffset+28,true);
     const dataStart=localOffset+30+localNameLen+localExtraLen;
     if(dataStart+compressed>view.byteLength)throw new Error('图片压缩数据不完整');
     let bytes=u8.slice(dataStart,dataStart+compressed);
     if(method===8){
      if(typeof DecompressionStream==='undefined')throw new Error('当前浏览器不支持 ZIP 的 DEFLATE 解压，请更新浏览器内核。');
      try{
       const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
       const chunks=[];let total=0;
       while(true){
        const part=await reader.read();
        if(part.done)break;
        chunks.push(part.value);total+=part.value.length;
       }
       bytes=new Uint8Array(total);
       let pos=0;
       for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.length;}
      }catch(error){
       throw new Error('ZIP 图片 DEFLATE 解压失败：'+(error?.message||String(error))+'。压缩数据可能不完整，或当前浏览器内核不兼容 deflate-raw。');
      }
     }else if(method!==0){
      throw new Error('暂不支持 ZIP 压缩方式：'+method);
     }
     const mime=/\.jpe?g$/i.test(name)?'jpeg':/\.webp$/i.test(name)?'webp':'png';
     let binary='';
     for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
     value='data:image/'+mime+';base64,'+btoa(binary);
     break;
    }
    offset+=46+nameLen+extraLen+commentLen;
   }
  }catch(error){
   throw new Error('无法解包 NovelAI 返回的图片 ZIP：'+(error?.message||String(error)));
  }
  if(!value)throw new Error('NovelAI 响应的 ZIP 中未找到 PNG/JPG/WebP 图片文件。');
  return value;
 }
 if(!c.endpoint||!c.apiKey)throw new Error('请先在拾帧设置中填写 OpenAI 兼容 API 地址和 Key');
 const model=String(c.model||'').toLowerCase();
 const negative=qlWithExtraNeg(String(negativeOverride??c.negative??''),c).trim();
 const requestedSize=String(ovOk?ov[0]+'x'+ov[1]:(c.size||'1024x1024'));const body={model:c.model||'gpt-image-1',prompt,n:1,size:requestedSize==='auto'?'1024x1024':requestedSize};
 if(model.includes('gpt-image')){
  body.quality=c.quality;
  if(negative)body.prompt=prompt+'\n\nAvoid these visual elements: '+negative;
 }else if(negative){
  body.negative_prompt=negative;
 }
 res=await fetch(c.endpoint.replace(/\/$/, '')+'/images/generations',{method:'POST',signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+c.apiKey},body:JSON.stringify(body)});
 raw=await res.text();
 try{data=JSON.parse(raw);}catch{throw new Error('接口返回非 JSON（HTTP '+res.status+'）');}
 if(!res.ok)throw new Error(data?.error?.message||'HTTP '+res.status);
 const item=data?.data?.[0];let url=item?.b64_json?'data:image/png;base64,'+item.b64_json:item?.url;
 const candidates=[data?.images?.[0],data?.output?.[0]];
 for(const v of candidates){
  if(url||v==null)continue;
  if(typeof v==='string')url=/^(data:|https?:)/.test(v)?v:'data:image/png;base64,'+v;
  else if(typeof v==='object')url=v.url||(v.b64_json?'data:image/png;base64,'+v.b64_json:null)||(v.image?'data:image/png;base64,'+v.image:null);
 }
 if(typeof url!=='string'||!url)throw new Error('响应中没有可识别的图片');
 return url;
}

function qlClamp01(v){return Math.max(0,Math.min(1,Number(v)));}
function qlHasStrength(v){return v!==undefined&&v!==null&&v!==''&&Number.isFinite(Number(v));}
// 强度覆盖表：组合模式存在 combo.vibeStrengths，独立选择模式存在 settings.activeVibeStrengths，键是池条目 poolId（组内每条参考各一个值）。
function qlVibeStrengthMap(combo,settings,create){
 const holder=combo||settings;if(!holder)return {};
 const key=combo?'vibeStrengths':'activeVibeStrengths';
 if(!holder[key]||typeof holder[key]!=='object'||Array.isArray(holder[key])){if(!create)return {};holder[key]={};}
 return holder[key];
}
function qlVibeEntryOverride(map,legacy,entry){
 const v=entry?.poolId!=null?map[entry.poolId]:undefined;
 if(qlHasStrength(v))return qlClamp01(v);
 if(qlHasStrength(legacy))return qlClamp01(legacy); // 兼容旧版“整组一个值”
 return null;
}
function qlApplyVibeStrengthOverride(vibe,combo,settings){
 if(!vibe||(!combo&&!settings))return vibe;
 const map=qlVibeStrengthMap(combo,settings,false),legacy=combo?combo.vibeStrength:settings.activeVibeStrength;
 const entries=Array.isArray(vibe.entries)?vibe.entries:[];
 let changed=false;
 const next=entries.map(e=>{const o=qlVibeEntryOverride(map,legacy,e);if(o==null)return e;changed=true;return {...e,strength:o};});
 if(!changed)return vibe;
 return {...vibe,entries:next,hasPayload:vibe.hasPayload};
}
function qlVibeStrengthDefault(vibe){
 const entries=Array.isArray(vibe?.entries)?vibe.entries:[];
 const values=entries.map(entry=>Number(entry?.strength??0.6)).filter(value=>Number.isFinite(value)&&value>=0&&value<=1);
 if(values.length)return values.reduce((sum,value)=>sum+value,0)/values.length;
 const extracted=extractUsableVibe(vibe?.raw||vibe);
 return Number.isFinite(Number(extracted?.strength))?Math.max(0,Math.min(1,Number(extracted.strength))):0.6;
}
function qlCurrentViewfinderVibeState(settings=cfg()){
 const combo=settings.activeConfigMode!=='separate'&&Number(settings.activeComboIndex)>=0?settings.combinations[Number(settings.activeComboIndex)]:null;
 const vibeIndex=combo?Number(combo.vibeIndex??-1):Number(settings.activeVibeIndex??-1);
 const vibe=vibeIndex>=0?settings.vibes[vibeIndex]:null;
 const raw=combo?combo.vibeStrength:settings.activeVibeStrength;
 const hasOverride=raw!==undefined&&raw!==null&&raw!==''&&Number.isFinite(Number(raw));
 return {combo,vibe,vibeIndex,strength:hasOverride?Math.max(0,Math.min(1,Number(raw))):qlVibeStrengthDefault(vibe)};
}
function qlVibeBenchHtml(){
 return '<details class="ql-card ql-vibe-strength-control" id="ql-vibe-strength-card"><summary>Vibe 加工栏 <span class="ql-muted" id="ql-bench-note"></span></summary>'
 +'<nav class="ql-bench-tabs" role="tablist" aria-label="加工栏模式"><button type="button" class="menu_button is-active" data-bench-mode="a">强度调节</button><button type="button" class="menu_button" data-bench-mode="b">组装调试</button></nav>'
 +'<div data-bench-panel="a"><p class="ql-muted"><span id="ql-viewfinder-vibe-name">当前组合未选择 Vibe</span> <span id="ql-viewfinder-vibe-source"></span></p><div id="ql-viewfinder-vibe-rows"></div><div class="ql-row"><button id="ql-viewfinder-vibe-reset" type="button" class="menu_button" disabled>恢复默认强度</button><button id="ql-viewfinder-save-combo" type="button" class="menu_button" hidden>存为预设组合</button></div></div>'
 +'<div data-bench-panel="b" hidden><label for="ql-bench-base">底稿</label><select id="ql-bench-base"></select>'
 +'<div class="ql-row" id="ql-bench-add-row"><select id="ql-bench-pool"></select><button id="ql-bench-add" type="button" class="menu_button">从 Vibe 池添加</button></div>'
 +'<div id="ql-bench-rows"></div>'
 +'<label class="ql-check"><input type="checkbox" id="ql-bench-use" checked> 取景生图时使用此草稿（只对手动生图生效，不改已保存的内容）</label>'
 +'<div class="ql-row"><button id="ql-bench-save-group" type="button" class="menu_button">存为 Vibe 组</button><button id="ql-bench-writeback" type="button" class="menu_button" hidden>写回组合强度</button><button id="ql-bench-clear" type="button" class="menu_button">清空草稿</button></div>'
 +'<p id="ql-bench-status" class="ql-muted" role="status"></p></div></details>';
}
// 组装调试草稿：只在内存里，刷新页面就没了；保存时才写进 Vibe 库 / 组合。
const qlBench={mode:'a',base:'blank',refs:[],useDraft:true};
function qlBenchLocked(){return String(qlBench.base).startsWith('combo:');}
function qlBenchPoolItems(s){return (Array.isArray(s.vibePool)?s.vibePool:[]).filter(p=>p&&p.id&&qlVibeEntryHasEncoding(p));}
function qlBenchLoadBase(value){
 const s=cfg();qlBench.base=value;qlBench.refs=[];
 let entries=[];
 if(value.startsWith('group:')){const g=s.vibes[Number(value.slice(6))];entries=g&&Array.isArray(g.entries)?g.entries:[];}
 else if(value.startsWith('combo:')){const c=s.combinations[Number(value.slice(6))],g=c&&Number(c.vibeIndex??-1)>=0?s.vibes[Number(c.vibeIndex)]:null;const applied=g?qlApplyVibeStrengthOverride(g,c,null):null;entries=applied&&Array.isArray(applied.entries)?applied.entries:[];}
 qlBench.refs=entries.filter(e=>e&&e.poolId!=null).map(e=>({poolId:e.poolId,strength:qlClamp01(e.strength??0.6),informationExtracted:qlClamp01(e.informationExtracted??1)}));
}
function qlBenchDraftVibe(){
 const card=document.querySelector('#ql-vibe-strength-card');
 if(!card||!card.open||qlBench.mode!=='b'||!qlBench.useDraft||!qlBench.refs.length)return null;
 const s=cfg(),refs=qlBench.refs.map(r=>({poolId:r.poolId,strength:r.strength,informationExtracted:r.informationExtracted}));
 const entries=qlVibeMaterialize({refs},s);
 if(!entries.length)return null;
 return {id:'bench-draft',name:'加工栏草稿',refs,entries,hasPayload:entries.some(qlVibeEntryHasEncoding)};
}
function qlBenchStatus(t){const el=$('#ql-bench-status');if(el)el.textContent=t||'';}
function renderVibeBench(){
 const baseSel=$('#ql-bench-base'),poolSel=$('#ql-bench-pool'),rows=$('#ql-bench-rows');
 if(!baseSel||!poolSel||!rows)return;
 const s=cfg(),locked=qlBenchLocked();
 baseSel.innerHTML='<option value="blank">空白（从 Vibe 池自选）</option>'
  +s.vibes.map((g,i)=>'<option value="group:'+i+'">Vibe 组：'+esc(g.name||('Vibe '+(i+1)))+'</option>').join('')
  +s.combinations.map((c,i)=>Number(c.vibeIndex??-1)>=0&&s.vibes[Number(c.vibeIndex)]?'<option value="combo:'+i+'">组合：'+esc(c.name||('组合 '+(i+1)))+'（调强度）</option>':'').join('');
 baseSel.value=[...baseSel.options].some(o=>o.value===qlBench.base)?qlBench.base:'blank';
 if(baseSel.value!==qlBench.base){qlBench.base='blank';}
 const used=new Set(qlBench.refs.map(r=>r.poolId));
 poolSel.innerHTML=qlBenchPoolItems(s).filter(p=>!used.has(p.id)).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name||'未命名')+'</option>').join('')||'<option value="">（Vibe 池里没有可用的编码）</option>';
 $('#ql-bench-add-row').hidden=locked;
 const pool=Array.isArray(s.vibePool)?s.vibePool:[];
 rows.innerHTML=qlBench.refs.map((r,i)=>{const p=pool.find(x=>x&&x.id===r.poolId);return '<div class="ql-vs-row"><div class="ql-vibe-strength-heading"><label for="ql-bench-s-'+i+'">'+esc(p?.name||'（已不在池中）')+'</label><span><strong>'+r.strength.toFixed(2)+'</strong>'+(locked?'':' <button type="button" class="menu_button ql-bench-del" data-bench-del="'+i+'" aria-label="移除">×</button>')+'</span></div><input id="ql-bench-s-'+i+'" type="range" min="0" max="1" step="0.01" value="'+r.strength+'" data-bench-i="'+i+'"></div>';}).join('')||'<p class="ql-muted">草稿是空的：选一个底稿，或从 Vibe 池添加参考。</p>';
 const use=$('#ql-bench-use');if(use)use.checked=qlBench.useDraft;
 const wb=$('#ql-bench-writeback');if(wb)wb.hidden=!locked;
 const sv=$('#ql-bench-save-group');if(sv)sv.disabled=!qlBench.refs.length;
 const note=$('#ql-bench-note');const card=$('#ql-vibe-strength-card');
 if(note)note.textContent=(card&&card.open&&qlBench.mode==='b'&&qlBench.useDraft&&qlBench.refs.length)?'· 草稿生效中':'';
}
function qlBenchSetMode(mode){
 qlBench.mode=mode==='b'?'b':'a';
 const card=$('#ql-vibe-strength-card');if(!card)return;
 card.querySelectorAll('[data-bench-mode]').forEach(b=>b.classList.toggle('is-active',b.dataset.benchMode===qlBench.mode));
 card.querySelectorAll('[data-bench-panel]').forEach(n=>{n.hidden=n.dataset.benchPanel!==qlBench.mode;});
 if(qlBench.mode==='b')renderVibeBench();else renderViewfinderVibeStrength();
 const note=$('#ql-bench-note');if(note)note.textContent=(card.open&&qlBench.mode==='b'&&qlBench.useDraft&&qlBench.refs.length)?'· 草稿生效中':'';
}
function qlBenchSaveGroup(){
 if(!qlBench.refs.length){qlBenchStatus('草稿是空的。');return;}
 const s=cfg();
 const input=window.prompt('给这个 Vibe 组起个名字：','新分组 '+(s.vibes.length+1));
 if(input===null)return;
 const name=input.trim()||('新分组 '+(s.vibes.length+1));
 s.vibes.push({id:qlUid(),name,refs:qlBench.refs.map(r=>({poolId:r.poolId,strength:r.strength,informationExtracted:r.informationExtracted})),source:'manual',createdAt:Date.now(),vibeVersion:2,_vibeMigrationVersion:1});
 qlVibeAttach(s);save();
 // 先更新预设组合编辑器，再执行其他区域渲染，避免后续渲染异常中断这次同步。
 const comboVibe=$('#ql-combo-vibe');
 if(comboVibe){const prior=comboVibe.value;comboVibe.innerHTML='<option value="-1">不使用 Vibe</option>'+s.vibes.map((v,i)=>'<option value="'+i+'">'+esc(v.name||('Vibe '+(i+1)))+'</option>').join('');if([...comboVibe.options].some(o=>o.value===prior))comboVibe.value=prior;}
 try{qlRenderVibeArea();}catch{}
 renderActiveVibes();renderBindings();
 renderVibeBench();
 qlBenchStatus('已存为 Vibe 组「'+name+'」，可以在 Vibe 库和组合里选用。');
}
function qlBenchWriteback(){
 if(!qlBenchLocked()){return;}
 const s=cfg(),combo=s.combinations[Number(qlBench.base.slice(6))];
 if(!combo){qlBenchStatus('找不到这个组合。');return;}
 const map=qlVibeStrengthMap(combo,s,true);
 for(const r of qlBench.refs)map[r.poolId]=qlClamp01(r.strength);
 delete combo.vibeStrength;combo.updatedAt=Date.now();
 save();renderViewfinderVibeStrength();
 qlBenchStatus('已把强度写回组合「'+(combo.name||'未命名')+'」（覆盖 Vibe 默认强度，不改 Vibe 库）。');
}
function renderViewfinderVibeStrength(){
 const box=$('#ql-viewfinder-vibe-rows'),name=$('#ql-viewfinder-vibe-name'),source=$('#ql-viewfinder-vibe-source'),reset=$('#ql-viewfinder-vibe-reset');
 if(!box)return;
 const state=qlCurrentViewfinderVibeState(),settings=cfg();
 const entries=state.vibe&&Array.isArray(state.vibe.entries)?state.vibe.entries:[];
 const map=qlVibeStrengthMap(state.combo,settings,false),legacy=state.combo?state.combo.vibeStrength:settings.activeVibeStrength;
 let hasOverride=false;
 box.innerHTML=entries.map((e,i)=>{
  const o=qlVibeEntryOverride(map,legacy,e);if(o!=null)hasOverride=true;
  const v=o!=null?o:qlClamp01(e.strength??0.6);
  return '<div class="ql-vs-row"><div class="ql-vibe-strength-heading"><label for="ql-vs-'+i+'">'+esc(e.name||('参考 '+(i+1)))+'</label><strong>'+v.toFixed(2)+'</strong></div><input id="ql-vs-'+i+'" type="range" min="0" max="1" step="0.01" value="'+v+'" data-vs-pool="'+esc(e.poolId||'')+'"'+(e.poolId?'':' disabled')+'></div>';
 }).join('');
 if(name)name.textContent=state.vibe?(state.vibe.name||'未命名 Vibe')+'（'+entries.length+' 条参考）':(state.combo?'当前组合未选择 Vibe':'当前未选择 Vibe');
 if(source)source.textContent=!state.vibe?'':('· '+(state.combo?('组合「'+(state.combo.name||'未命名')+'」'):'独立选择')+(hasOverride?'已自定义强度，生图时覆盖 Vibe 默认值':'使用 Vibe 默认强度'));
 if(reset)reset.disabled=!state.vibe||!hasOverride;
 const saveBtn=$('#ql-viewfinder-save-combo');
 if(saveBtn){const sep=settings.activeConfigMode==='separate';saveBtn.hidden=!sep;saveBtn.disabled=!(Number(settings.activePresetIndex??-1)>=0||Number(settings.activeVibeIndex??-1)>=0);}
}
// 把「独立选择」当前的画师串 + Vibe（含每条参考的强度）一键存成预设组合
function qlSaveSeparateAsCombo(){
 const s=cfg();
 if(s.activeConfigMode!=='separate'){status('只有独立选择模式可以存为预设组合。');return;}
 const artistIndex=Number(s.activePresetIndex??-1),vibeIndex=Number(s.activeVibeIndex??-1);
 const artist=artistIndex>=0?s.presets[artistIndex]:null,vibe=vibeIndex>=0?s.vibes[vibeIndex]:null;
 if(!artist&&!vibe){status('请先选择画师串或 Vibe。');return;}
 const fallback=[artist?.name,vibe?.name].filter(Boolean).join(' + ');
 const input=window.prompt('给这个预设组合起个名字：',fallback);
 if(input===null)return;
 const name=input.trim()||fallback||'新组合';
 const item={name,artistIndex:artist?artistIndex:-1,vibeIndex:vibe?vibeIndex:-1,updatedAt:Date.now()};
 if(vibe){
  const map=qlVibeStrengthMap(null,s,false),out={};
  for(const e of (vibe.entries||[]))if(e.poolId!=null&&qlHasStrength(map[e.poolId]))out[e.poolId]=qlClamp01(map[e.poolId]);
  if(Object.keys(out).length)item.vibeStrengths=out;
  if(qlHasStrength(s.activeVibeStrength))item.vibeStrength=qlClamp01(s.activeVibeStrength);
 }
 s.combinations.unshift(item);qlShiftComboRefs(s,n=>n+1);
 save();renderLibrary();renderActivePresets();renderBindings();renderViewfinderVibeStrength();
 status('已存为预设组合：'+name+'（切到「组合」模式即可选用）');
}
function saveViewfinderVibeStrength(poolId,value){
 const state=qlCurrentViewfinderVibeState();
 if(!state.vibe||!poolId)return;
 qlVibeStrengthMap(state.combo,cfg(),true)[poolId]=qlClamp01(value);
 save();
}
function resetViewfinderVibeStrength(){
 const state=qlCurrentViewfinderVibeState(),settings=cfg();
 if(!state.vibe)return;
 const map=qlVibeStrengthMap(state.combo,settings,true);
 for(const e of (state.vibe.entries||[]))if(e.poolId!=null)delete map[e.poolId];
 if(state.combo)delete state.combo.vibeStrength;else settings.activeVibeStrength=null;
 save();
 renderViewfinderVibeStrength();
}
/**
 * 统一所有入口的有效提示词：手动生图、聊天标记、状态栏和重绘都应使用同一组已启用预设。
 * 手动生图会自行组装参数；其他入口走此包装函数，避免自动触发漏掉画师串/Vibe。
 */
function resolveActiveGeneration(prompt, negativeOverride){
 const s=cfg(),combo=s.activeConfigMode!=='separate'&&Number(s.activeComboIndex)>=0?s.combinations[Number(s.activeComboIndex)]:null;
 const presetIndex=combo?Number(combo.artistIndex??-1):Number(s.activePresetIndex??-1);
 const preset=presetIndex>=0?s.presets[presetIndex]:null;
 const vibeIndex=combo?Number(combo.vibeIndex??-1):Number(s.activeVibeIndex??-1);
 const vibe=vibeIndex>=0?s.vibes[vibeIndex]:null;
 const finalPrompt=[preset?.positive,String(prompt??'').trim()].filter(Boolean).join(', ');
 const baseNegative=String(negativeOverride??s.negative??'').trim();
 const finalNegative=negativeOverride==null
  ?[baseNegative,preset?.negative].filter(Boolean).join(', ')
  :baseNegative;
 return {prompt:finalPrompt,negative:finalNegative,vibe:qlApplyVibeStrengthOverride(vibe,combo,s)};
}
// 组合列表新增（插到最前）/删除后，所有保存“第几个组合”的地方都要一起挪，漏一个就会串位。
function qlShiftComboRefs(s,mapFn){
 const keys=['combinationIndex','sbComboIndex','eggComboIndex','phoneComboIndex'];
 const fix=(o,k)=>{if(!o||o[k]==null)return;const n=Number(o[k]);if(Number.isInteger(n)&&n>=0)o[k]=mapFn(n);};
 for(const b of s.bindings||[])for(const k of keys)fix(b,k);
 for(const k of ['activeComboIndex','globalComboIndex','sbComboIndex','eggComboIndex','phoneComboIndex'])fix(s,k);
}
let qlEditThumb='',qlEditFull='';
// 从相册「载入提示词」时的一次性临时收藏目标：只在下一次点击收藏时生效一次，用完立刻清空，
// 不写进 cfg()，所以不会覆盖用户长期保存的默认收藏相册，也不需要刷新网页就能生效/复原。
let qlPendingAlbumTarget=null;
function qlShowEditThumb(){const img=$('#ql-char-thumb'),clr=$('#ql-char-thumb-clear');if(!img)return;img.dataset.full=qlEditFull||'';if(qlEditThumb){img.src=qlEditThumb;img.hidden=false;if(clr)clr.hidden=false;}else{img.removeAttribute('src');img.hidden=true;if(clr)clr.hidden=true;}}
// 服装库：每条外貌词下面可以挂几套“场景触发词 → 追加服装 tag”，编辑时先放这个数组里，点保存才写进词条。
let qlEditOutfits=[];
function qlRenderOutfits(){
 const list=$('#ql-outfit-list');if(!list)return;
 list.innerHTML=qlEditOutfits.map((o,i)=>'<div class="ql-outfit-row" data-outfit-row="'+i+'"><input type="text" data-outfit-triggers="'+i+'" placeholder="触发词，用 | 或逗号分隔，比如 排球|volleyball|训练馆" value="'+esc(o.triggers||'')+'"><textarea data-outfit-text="'+i+'" placeholder="场景命中后追加的服装生图词">'+esc(o.text||'')+'</textarea><button type="button" class="menu_button" data-outfit-del="'+i+'">删除这套</button></div>').join('')||'<p class="ql-muted">还没有服装，点下面「新增服装」加一套——只有当前画面提示词里出现了触发词才会追加，没出现就不影响基础外貌。</p>';
 list.querySelectorAll('[data-outfit-triggers]').forEach(input=>input.addEventListener('input',()=>{qlEditOutfits[Number(input.dataset.outfitTriggers)].triggers=input.value;}));
 list.querySelectorAll('[data-outfit-text]').forEach(ta=>ta.addEventListener('input',()=>{qlEditOutfits[Number(ta.dataset.outfitText)].text=ta.value;}));
 list.querySelectorAll('[data-outfit-del]').forEach(b=>b.addEventListener('click',()=>{qlEditOutfits.splice(Number(b.dataset.outfitDel),1);qlRenderOutfits();}));
}
// 把“固定外貌词”和命中触发词的服装拼成一整段，交给 qlApplyConditional 按老办法处理——服装库本质就是帮你自动生成 [触发词]内容 这种写法，省得手动去一大段里扒拉。
function qlEffectiveAppearance(e){
 const base=String(e?.appearance||'').trim();
 const outfits=Array.isArray(e?.outfits)?e.outfits:[];
 const extra=outfits.filter(o=>o&&String(o.text||'').trim()&&String(o.triggers||'').trim()).map(o=>'['+String(o.triggers).trim()+']'+String(o.text).trim());
 return [base,...extra].filter(Boolean).join(', ');
}
// 和相册头像一样：直接把图缩到 768 以内存进设置，列表和放大用同一张。
async function qlSetEditImage(src){qlEditThumb=await qlThumbFromSrc(src);qlEditFull='';}
async function qlThumbFromSrc(src){const im=await qlLoadImageSrc(src);return qlImageToCanvas(im,768).toDataURL('image/jpeg',0.88);}
// 拾帧相册的网格/翻页视图之前一直直接读 record.dataUrl（原图，NAI 出的图经常好几 MB），
// 一页哪怕只铺 6 张也要一次性加载几十 MB——这就是"有些图要刷很久才出来"的根因，不是文件
// 丢了（丢了的话会一直裂图，不会"过一会就出来"）。这里按角色词库头像同一套思路，给相册也
// 配一张小预览图：第一次见到某张图时现读一遍原图生成小图，转存成单独的小文件（不占 settings
// 体积），存进 record.thumb，下次再打开这张相册就直接读小图，不用再等原图。
// 并发/重复触发防护：同一条 record 正在生成缩略图时，后来者复用同一个 Promise，不再重复生成。
async function qlEnsureRecordThumb(record){
 if(!record||typeof record!=='object')return '';
 if(record.thumb)return record.thumb;
 if(record._qlThumbJob)return record._qlThumbJob;
 const src=record.dataUrl;
 if(typeof src!=='string'||!src)return '';
 const job=(async()=>{
  try{
   const thumbDataUrl=await qlThumbFromSrc(src);
   const path=await persistImageToTavern(thumbDataUrl,String(record.taskKey||record.id||record.at||Date.now())+'-thumb');
   record.thumb=path;
   // 渲染时传进来的 record 大多是 {...record} 克隆出来的（相册/缓存列表到处都这么写），
   // 改克隆的 .thumb 存不进设置——按 uid（qlUidOf 保证每条记录都有）找回 cfg().records
   // 里那条真正会被 save() 写盘的记录，一起补上，下次打开才不用重新生成。
   if(record.uid){const live=(cfg().records||[]).find(r=>r&&r.uid===record.uid);if(live&&live!==record)live.thumb=path;}
   save();
   return path;
  }catch(error){
   console.warn('[拾帧] 生成相册缩略图失败，先继续显示原图。',error);
   return '';
  }finally{
   delete record._qlThumbJob;
  }
 })();
 record._qlThumbJob=job;
 return job;
}
// 渲染完一批相册/缓存图片之后调用：谁还没有缩略图，就在后台补一张，生成好了直接把对应
// <img> 的 src 换过去，不用整块重渲染。selector 对应各处用来定位单张图片按钮的 data 属性。
function qlPatchMissingThumbs(container,items,selector){
 if(!container||!Array.isArray(items))return;
 for(const record of items){
  if(!record||record.thumb||!record.dataUrl)continue;
  const index=record._cacheIndex;if(index==null)continue;
  const img=container.querySelector('['+selector+'="'+index+'"] img');
  if(!img)continue;
  qlEnsureRecordThumb(record).then(path=>{if(path&&img.isConnected)img.src=path;}).catch(()=>{});
 }
}
// 有正在编辑的已有词条就直接写进去；新词条先放着，点“保存角色词条”时一起存。
function qlApplyEditThumb(){const edit=$('#ql-character-save')?.dataset.edit;if(edit!==undefined){const c=cfg(),item=c.characters[Number(edit)];if(item){item.thumb=qlEditThumb;item.thumbFull=qlEditFull;save();renderLibrary();return true;}}return false;}
function findCharacterBinding(characterId, characterName, settings=cfg()){
 const id=characterId==null?'':String(characterId),name=String(characterName||'').trim();
 const okc=v=>Number.isInteger(Number(v))&&Number(v)>=0&&!!settings.combinations[Number(v)];const valid=b=>!!b&&(okc(b.combinationIndex)||okc(b.sbComboIndex)||okc(b.eggComboIndex)||okc(b.phoneComboIndex)||!!(b.bodySize||b.sbSize||b.eggSize||b.phoneSize));
 const bindings=Array.isArray(settings.bindings)?settings.bindings:[];
 if(id!==''){const byKey=bindings.find(b=>String(b.characterKey??'')===id&&valid(b));if(byKey)return byKey;}
 return name?bindings.find(b=>String(b.characterName||'').trim()===name&&valid(b))||null:null;
}
function resolveCombinationGeneration(prompt, comboIndex, settings=cfg()){
 const index=Number(comboIndex),combo=Number.isInteger(index)&&index>=0?settings.combinations[index]:null;
 const presetIndex=combo?Number(combo.artistIndex??-1):-1,vibeIndex=combo?Number(combo.vibeIndex??-1):-1;
 const preset=presetIndex>=0?settings.presets[presetIndex]:null,vibe=vibeIndex>=0?settings.vibes[vibeIndex]:null;
 return {prompt:[preset?.positive,String(prompt??'').trim()].filter(Boolean).join(', '),negative:String(preset?.negative??'').trim(),vibe:qlApplyVibeStrengthOverride(vibe,combo,null),presetIndex,preset,vibeIndex,comboIndex:combo?index:-1};
}
// ===== 角色名 → 外貌词 自动替换（正文 / 状态栏标签）=====
// 世界书让模型直接在 tag 里写角色名（可带权重：克劳德:1.2、(克劳德:1.2)、1.2::克劳德::、$克劳德$），
// 最终提交前把它替换成「角色词库」里对应词条的外貌词。词条名可用 | 分隔多个别名。
// 匹配优先级：当前角色卡绑定的词条 → 未绑定角色卡的词条 → 用户外貌（名字「用户」或当前用户名）→ 其他角色卡的词条（兜底）。
// 角色名匹配统一转为简体后再去除空格和标点，兼容 LLM 繁/简体输出差异。
// 仅用于内部匹配键；不改写正文、作品库原始名称或最终提示词。
const QL_TRAD_TO_SIMPLIFIED={'萬':'万','與':'与','專':'专','業':'业','叢':'丛','東':'东','絲':'丝','丟':'丢','兩':'两','嚴':'严','個':'个','豐':'丰','臨':'临','為':'为','麗':'丽','舉':'举','麼':'么','義':'义','烏':'乌','樂':'乐','喬':'乔','習':'习','鄉':'乡','書':'书','買':'买','亂':'乱','爭':'争','於':'于','虧':'亏','亞':'亚','產':'产','親':'亲','億':'亿','僅':'仅','從':'从','倉':'仓','儀':'仪','們':'们','價':'价','眾':'众','優':'优','會':'会','偉':'伟','傳':'传','傷':'伤','倫':'伦','佈':'布','佔':'占','體':'体','餘':'余','俠':'侠','侶':'侣','係':'系','偵':'侦','側':'侧','偽':'伪','兒':'儿','兌':'兑','黨':'党','蘭':'兰','關':'关','興':'兴','養':'养','獸':'兽','內':'内','冊':'册','寫':'写','軍':'军','農':'农','沖':'冲','決':'决','況':'况','凍':'冻','凜':'凛','幾':'几','處':'处','劃':'划','劉':'刘','則':'则','剛':'刚','創':'创','劇':'剧','劍':'剑','劑':'剂','勸':'劝','辦':'办','務':'务','動':'动','勵':'励','勞':'劳','勝':'胜','勢':'势','區':'区','醫':'医','華':'华','協':'协','單':'单','賣':'卖','衛':'卫','卻':'却','廠':'厂','廳':'厅','歷':'历','厲':'厉','壓':'压','厭':'厌','參':'参','雙':'双','發':'发','變':'变','嘆':'叹','嗎':'吗','啟':'启','吳':'吴','員':'员','問':'问','啞':'哑','嘩':'哗','喚':'唤','喫':'吃','圍':'围','園':'园','國':'国','圓':'圆','圖':'图','團':'团','場':'场','塊':'块','壇':'坛','壞':'坏','壯':'壮','聲':'声','備':'备','復':'复','夠':'够','夢':'梦','夾':'夹','奪':'夺','奮':'奋','婦':'妇','媽':'妈','孫':'孙','學':'学','寧':'宁','寶':'宝','實':'实','寬':'宽','對':'对','導':'导','將':'将','專':'专','尋':'寻','層':'层','屬':'属','岡':'冈','島':'岛','巖':'岩','嶺':'岭','嶽':'岳','幣':'币','幫':'帮','幹':'干','庫':'库','應':'应','廟':'庙','廢':'废','廣':'广','莊':'庄','慶':'庆','廁':'厕','廂':'厢','廈':'厦','廚':'厨','開':'开','異':'异','彈':'弹','強':'强','當':'当','錄':'录','彎':'弯','彙':'汇','徑':'径','徵':'征','憶':'忆','懷':'怀','態':'态','慘':'惨','慣':'惯','慮':'虑','愛':'爱','懸':'悬','戲':'戏','戶':'户','拋':'抛','挾':'挟','捨':'舍','掃':'扫','揚':'扬','換':'换','據':'据','損':'损','搖':'摇','摺':'折','撲':'扑','撫':'抚','擋':'挡','擔':'担','擁':'拥','擇':'择','擴':'扩','擺':'摆','攜':'携','攝':'摄','敗':'败','數':'数','斷':'断','無':'无','舊':'旧','時':'时','晉':'晋','晝':'昼','暈':'晕','暉':'晖','暢':'畅','曆':'历','曉':'晓','朧':'胧','標':'标','棄':'弃','樣':'样','樹':'树','橋':'桥','機':'机','權':'权','條':'条','來':'来','極':'极','榮':'荣','槍':'枪','樓':'楼','歐':'欧','歡':'欢','歲':'岁','歸':'归','殘':'残','殼':'壳','毀':'毁','氣':'气','漢':'汉','湯':'汤','溝':'沟','沒':'没','滅':'灭','滿':'满','漁':'渔','潔':'洁', '師':'师','櫻':'樱','澤':'泽','瀨':'濑','結':'结','淵':'渊','嶋':'岛','颯':'飒','驅':'驱','邏':'逻','纖':'纤','練':'练','緻':'致','綺':'绮','繡':'绣','瓊':'琼','瑤':'瑶','璽':'玺','蘋':'苹','蘊':'蕴','薔':'蔷','薇':'薇','蘊':'蕴','蠟':'蜡','蟲':'虫','蠻':'蛮','襲':'袭','覓':'觅','覺':'觉','譯':'译','譜':'谱','贏':'赢','贖':'赎','趨':'趋','躊':'踌','躍':'跃','轟':'轰','辮':'辫','辭':'辞','遼':'辽','鄧':'邓','鄒':'邹','釀':'酿','鑰':'钥','鑽':'钻','鑒':'鉴','鈴':'铃','鋒':'锋','鋸':'锯','鎮':'镇','鏽':'锈','鐵':'铁','鑄':'铸','閔':'闵','閣':'阁','闊':'阔','隸':'隶','隻':'只','雖':'虽','霽':'霁','韻':'韵','頌':'颂','頗':'颇','頻':'频','題':'题','額':'额','顛':'颠','顱':'颅','顏':'颜','飢':'饥','餃':'饺','餓':'饿','餡':'馅','饅':'馒','驅':'驱','驍':'骁','驛':'驿','髒':'脏','鬥':'斗','魷':'鱿','鯨':'鲸','鱗':'鳞','鷹':'鹰','潛':'潜','濕':'湿','濟':'济','濤':'涛','濫':'滥','灣':'湾','災':'灾','煉':'炼','熱':'热','爺':'爷','牆':'墙','狀':'状','獎':'奖','獨':'独','獲':'获','環':'环','現':'现','畫':'画','療':'疗','瘋':'疯','癡':'痴','皺':'皱','盡':'尽','監':'监','盤':'盘','眾':'众','睜':'睁','瞭':'了','礎':'础','禮':'礼','禍':'祸','種':'种','稱':'称','稅':'税','穀':'谷','積':'积','穎':'颖','窩':'窝','竄':'窜','競':'竞','筆':'笔','節':'节','範':'范','築':'筑','簡':'简','簽':'签','籌':'筹','籃':'篮','籠':'笼','糧':'粮','糾':'纠','紅':'红','約':'约','級':'级','紛':'纷','紙':'纸','紋':'纹','納':'纳','紐':'纽','純':'纯','紗':'纱','線':'线','練':'练','組':'组','細':'细','終':'终','經':'经','綠':'绿','綱':'纲','網':'网','綴':'缀','綵':'彩','緊':'紧','緒':'绪','維':'维','綿':'绵','緣':'缘','編':'编','緩':'缓','緯':'纬','縣':'县','縱':'纵','總':'总','績':'绩','織':'织','繞':'绕','繪':'绘','繳':'缴','繼':'继','纖':'纤','纜':'缆','罰':'罚','罷':'罢','羅':'罗','翹':'翘','聖':'圣','聞':'闻','聯':'联','聰':'聪','職':'职','聽':'听','肅':'肃','腦':'脑','腫':'肿','腳':'脚','脫':'脱','臉':'脸','臺':'台','艙':'舱','艦':'舰','艱':'艰','艷':'艳','藝':'艺','蘇':'苏','藥':'药','虛':'虚','號':'号','術':'术','衝':'冲','補':'补','裝':'装','裏':'里','裡':'里','製':'制','複':'复','褲':'裤','襖':'袄','襯':'衬','襪':'袜','見':'见','觀':'观','規':'规','覺':'觉','覽':'览','觸':'触','訂':'订','計':'计','訊':'讯','討':'讨','訓':'训','託':'托','記':'记','講':'讲','許':'许','論':'论','設':'设','訪':'访','證':'证','評':'评','識':'识','試':'试','詩':'诗','誠':'诚','話':'话','詳':'详','誇':'夸','誌':'志','認':'认','誤':'误','說':'说','請':'请','諸':'诸','諾':'诺','讀':'读','讓':'让','貝':'贝','負':'负','財':'财','責':'责','貨':'货','販':'贩','貪':'贪','貫':'贯','貴':'贵','貸':'贷','費':'费','賀':'贺','賂':'赂','賃':'赁','賄':'贿','資':'资','賈':'贾','賊':'贼','賑':'赈','賓':'宾','賜':'赐','賞':'赏','賠':'赔','賢':'贤','賣':'卖','賤':'贱','賦':'赋','質':'质','賭':'赌','賴':'赖','賺':'赚','賽':'赛','贈':'赠','贊':'赞','趕':'赶','趙':'赵','趨':'趋','跡':'迹','踐':'践','躍':'跃','軌':'轨','軒':'轩','軟':'软','軸':'轴','較':'较','載':'载','輔':'辅','輛':'辆','輩':'辈','輪':'轮','輯':'辑','輸':'输','轄':'辖','轉':'转','辭':'辞','辯':'辩','農':'农','迴':'回','這':'这','進':'进','遠':'远','適':'适','選':'选','遺':'遗','還':'还','邊':'边','達':'达','遷':'迁','過':'过','運':'运','遊':'游','郵':'邮','鄰':'邻','鄭':'郑','醜':'丑','釋':'释','針':'针','鈔':'钞','鐘':'钟','鋼':'钢','錢':'钱','錯':'错','鍋':'锅','鍵':'键','鎖':'锁','鏡':'镜','長':'长','門':'门','閃':'闪','閉':'闭','閒':'闲','間':'间','隊':'队','陽':'阳','陰':'阴','陣':'阵','階':'阶','際':'际','陸':'陆','陳':'陈','險':'险','隨':'随','隱':'隐','隻':'只','難':'难','雲':'云','電':'电','霧':'雾','靈':'灵','靜':'静','頂':'顶','項':'项','順':'顺','須':'须','顧':'顾','顯':'显','風':'风','飛':'飞','飄':'飘','飯':'饭','飲':'饮','飼':'饲','飽':'饱','餅':'饼','養':'养','館':'馆','馬':'马','馮':'冯','駕':'驾','駛':'驶','騎':'骑','騙':'骗','騰':'腾','驚':'惊','驗':'验','髮':'发','鬆':'松','魚':'鱼','魯':'鲁','鮮':'鲜','鯉':'鲤','鳥':'鸟','鳴':'鸣','鴨':'鸭','鴻':'鸿','鵬':'鹏','鶴':'鹤','麥':'麦','黃':'黄','點':'点','齊':'齐','齋':'斋','齒':'齿','龍':'龙','龜':'龟'};
function qlNormName(x){return Array.from(String(x??''),ch=>QL_TRAD_TO_SIMPLIFIED[ch]||ch).join('').toLowerCase().replace(/[\s\u3000"'“”‘’「」『』【】\[\]()（）{}<>《》_\-–—·•.,，。:：;；!！?？$]/g,'');}
function qlParseNameTag(tag){
 let t=String(tag||'').trim(),weight=null,m,wrapped=false;
 if((m=t.match(/^(-?\d+(?:\.\d+)?)::\s*([\s\S]+?)\s*::$/))){weight=Number(m[1]);t=m[2];wrapped=true;}
 else if((m=t.match(/^[({]+\s*([\s\S]+?)\s*[:：]\s*(-?\d+(?:\.\d+)?)\s*[)}]+$/))){t=m[1];weight=Number(m[2]);}
 else if((m=t.match(/^([\s\S]+?)\s*[:：]\s*(-?\d+(?:\.\d+)?)$/))){t=m[1];weight=Number(m[2]);}
 const d=t.match(/^\$([\s\S]+)\$$/);if(d)t=d[1];
 return {core:t.trim(),weight,wrapped};
}
// 「用户外貌」按名字对应当前 persona：名字（含 | 别名）能对上当前用户名的那一条算数。
// 对不上时：只有名叫「用户 / user / {{user}}」的通用条目才当作“我的固定外貌”；否则当前用户按原创角色处理
// （不进角色名单、不替换名字，让模型按人设自己写外貌），不会再默认拿第一条。
function qlActiveUserEntry(s,userName){
 const users=(s.characters||[]).filter(e=>e&&typeof e==='object'&&e.characterKey==='__user__'&&String(e.name||'').trim()&&String(e.appearance||'').trim());
 if(!users.length)return null;
 const namesOf=e=>String(e.name).split('|').map(qlNormName).filter(Boolean);
 const un=qlNormName(userName||'');
 const match=un&&users.find(e=>namesOf(e).includes(un));
 if(match)return match;
 return users.find(e=>namesOf(e).some(n=>['用户','user','{{user}}'].includes(n)))||null;
}
// 词库外的名字怎么处理：默认 ask＝先弹窗提醒去加词条（选「仍然生成」时名字会被去掉，不会原样提交）；strip＝不弹窗直接去掉；go＝只提示、名字原样保留。
function qlMissingAction(){const v=cfg().missingNameAction;return ['ask','go','strip'].includes(v)?v:'ask';}
// 角色词条是否属于「当前这张角色卡」：characterKey 存的是保存那一刻角色卡列表里的下标，
// 酒馆角色卡顺序一变（增删角色卡、重新导入）下标就会跟着漂移，继续用下标判断会把词条错配给
// 现在排在这个位置的另一张卡——两张卡同时显示同一批词条、删一边两边都消失，根源都在这。
// avatar 是角色卡的稳定身份，词条只要记录了 avatar 就该优先信它，不再看下标；
// 只有真没存 avatar 的老词条，才退回按下标匹配（兼容早期数据，有漂移风险但没有更好的依据）。
function qlEntryMatchesCard(e,cardKey,cardAvatar){
 if(!e||typeof e!=='object')return false;
 if(e.characterKey==null||e.characterKey===''||e.characterKey==='__user__')return false;
 const hasAvatar=!!String(e.characterAvatar||'').trim();
 if(hasAvatar)return !!cardAvatar&&String(e.characterAvatar)===String(cardAvatar);
 return String(e.characterKey)===String(cardKey??'');
}
// 「查看全部角色词条」用：把一条词条标成它实际属于哪张角色卡，供分组展示，
// 这样忘了当初是在哪张卡里写的，也能从全部列表里直接找到。跟 qlEntryMatchesCard
// 同一套优先级（avatar 优先于下标），卡找不到（改名/删掉了）就用保存时记录的名字兜底，并注明一下。
function qlResolveEntryCardLabel(e,cards){
 if(!e||typeof e!=='object')return '未知';
 if(e.characterKey==='__user__')return '用户外貌';
 if(e.characterKey==null||e.characterKey==='')return '未绑定角色卡';
 const hasAvatar=!!String(e.characterAvatar||'').trim();
 const found=hasAvatar?(cards||[]).find(c=>String(c?.avatar||'')===String(e.characterAvatar)):(Number.isInteger(Number(e.characterKey))?(cards||[])[Number(e.characterKey)]:null);
 if(found)return found.name||found.avatar||'未命名角色卡';
 return (e.characterName?String(e.characterName):'角色卡')+'（已改名或删除，按保存时的记录显示）';
}
function qlNameReplaceMode(s=cfg()){
 if(s.nameReplaceEnabled===false)return 'off';
 return ['inline','characters'].includes(s.nameReplaceMode)?s.nameReplaceMode:'characters';
}
// 「名字↔外貌对应规则」的两种模式：'inject'＝拾帧注入（老行为，A 类只写名字，外貌由插件固定注入，
// 需要判断名字在不在词库里）；'modelWrite'＝模型自写（已登记角色并入原来 C1 的写法：不写名字，
// 只写外貌，外貌来源从"人设/角色卡"多一条"拾帧词库登记"，两种来源写法一致，不再需要
// "这个名字在不在词库里"的判断）。只影响"已登记角色"这一类，B（同人名场面角色）/C2（纯 NPC）
// 两类的写法完全不受这个开关影响，世界书那边也是这么约定的。
function qlCharacterAppearanceMode(s=cfg()){
 return s.characterAppearanceMode==='modelWrite'?'modelWrite':'inject';
}
// 括号组：(名字:1.2, 表情, 服装, source#动作) → 去掉外层括号，返回内部 tag 列表；不是整体括号则返回 null。
function qlUnwrapGroup(tag){
 const t=String(tag||'').trim();
 if(!/^[({]/.test(t))return null;
 let depth=0;
 for(let i=0;i<t.length;i++){
  const ch=t[i];
  if('([{'.includes(ch))depth++;else if(')]}'.includes(ch)){depth--;if(depth===0&&i<t.length-1)return null;}
 }
 if(depth!==0||!/[)\]}]$/.test(t))return null;
 return qlSplitTags(t.slice(1,-1));
}
const qlMissingNameShown=new Map();
function qlWarnMissingNames(names,stripped){
 const now=Date.now(),fresh=[];
 for(const n of names){if(now-(qlMissingNameShown.get(n)||0)>60000){qlMissingNameShown.set(n,now);fresh.push(n);}}
 if(!fresh.length)return;
 const msg=stripped?'提示词里有不在角色词库的名字：'+fresh.join('、')+'，已去掉名字，其余词照常生成。想让它带固定外貌，可在「词库 → 角色词条库」添加同名词条。':'角色词库里没找到：'+fresh.join('、')+'。请在「词库 → 角色词条库」添加同名词条（可用 | 写别名），否则名字会原样留在提示词里。';
 console.warn('[拾帧] '+msg);
 try{window.toastr?.warning(msg,'拾帧',{timeOut:8000});}catch{}
}
// ===== 作品库（同人角色名 → Danbooru 标准 tag 兜底）=====
// 数据：s.workLibrary=[{id,name,canonical,work}]，name 可用 | 写多个别名（中文/英文都行），
// canonical 是完整的「英文名(作品名)」写法，和世界书约定的 1.2::英文名(作品名):: 格式里括号内的内容一致。
// 自用、手动导入，不内置任何默认数据；只在角色词库里找不到名字时才当兜底查这张表，角色词库优先级始终更高。
// 导入文本格式：一行一条，"中文名=英文名(作品名)"；# 开头或空行会被跳过。
function qlParseWorkLibraryText(text){
 const out=[];
 for(const raw of String(text||'').split(/\r?\n/)){
  const line=raw.trim();
  if(!line||line.startsWith('#'))continue;
  const eq=line.indexOf('=');
  if(eq<0)continue;
  const name=line.slice(0,eq).trim(),canonical=line.slice(eq+1).trim();
  if(!name||!canonical)continue;
  const m=canonical.match(/^([\s\S]+?)\(([^()]+)\)\s*$/);
  out.push({name,canonical,work:m?m[2].trim():''});
 }
 return out;
}
// JSON 导入：接受 {entries:[{name,canonical,work}]} 或直接传入条目数组。
function qlParseWorkLibraryJson(text){
 let data;try{data=JSON.parse(text);}catch{throw new Error('不是有效的 JSON');}
 const arr=Array.isArray(data)?data:Array.isArray(data?.entries)?data.entries:null;
 if(!arr)throw new Error('JSON 里没找到 entries 数组');
 return arr.map(e=>({name:String(e?.name||'').trim(),canonical:String(e?.canonical||'').trim(),work:String(e?.work||'').trim()})).filter(e=>e.name&&e.canonical);
}
function qlWorkLibraryImport(entries){
 const s=cfg();
 if(!Array.isArray(s.workLibrary))s.workLibrary=[];
 const seen=new Set(s.workLibrary.map(e=>qlNormName(e.name)+'@@'+qlNormName(e.work)));
 let added=0,skipped=0;
 for(const e of entries){
  if(!e||!e.name||!e.canonical)continue;
  const key=qlNormName(e.name)+'@@'+qlNormName(e.work);
  if(seen.has(key)){skipped++;continue;}
  seen.add(key);
  s.workLibrary.push({id:qlUid(),name:e.name,canonical:e.canonical,work:e.work});
  added++;
 }
 save();
 return {added,skipped};
}
// 别名索引：每条的 | 分隔别名 + canonical 里去掉「(作品名)」后的裸英文名，都能命中。
function qlWorkLibraryIndex(s=cfg()){
 const map=new Map();
 for(const e of (s.workLibrary||[])){
  if(!e||!e.canonical)continue;
  const aliases=String(e.name||'').split('|').map(x=>x.trim()).filter(Boolean);
  const bare=String(e.canonical).replace(/\([^()]*\)\s*$/,'').trim();
  if(bare)aliases.push(bare);
  for(const a of aliases){const n=qlNormName(a);if(n&&!map.has(n))map.set(n,e);}
 }
 return map;
}
// ===== 通用词（质量 / 身体结构）自动注入 =====
// 数据：s.genericWords={on,anyOn,position,sets:[{id,name,gender:'female'|'male'|'any',text,negative}],pick:{female,male,any}}
// pick 的值：词组 id；'none'＝明确不用；any 缺省＝自动挑第一套（常驻）；男/女缺省＝不用。全局生效，不再区分角色卡（旧版按角色卡分开的选择会自动迁移成全局一份）。
function qlGenericCfg(){
 const g=cfg().genericWords,o=g&&typeof g==='object'?g:{};
 if(o.pick&&typeof o.pick==='object'&&o.pick['*']&&typeof o.pick['*']==='object')o.pick={...o.pick['*']};
 return o;
}
function qlMergeWords(base,extra,position){
 const b=String(base||'').trim().replace(/[,，\s]+$/,''),x=String(extra||'').trim().replace(/[,，\s]+$/,'');
 if(!x)return b;if(!b)return x;
 const norm=t=>String(t).trim().toLowerCase().replace(/\s+/g,' ');
 const have=new Set(qlSplitTags(b).map(norm));
 const add=qlSplitTags(x).filter(t=>!have.has(norm(t))).join(', ');
 if(!add)return b;
 return position==='front'?add+', '+b:b+', '+add;
}
// 自动识别性别：优先用词条里手动选的性别，否则看外貌词里有没有 1girl / 1boy 等。
function qlDetectGender(entry){
 const m=entry&&entry.gender;if(m==='male'||m==='female')return m;
 const t=String(entry&&entry.appearance||'').toLowerCase();
 const f=/\b(?:[1-9]girls?|girls?|females?|[1-9]?wom[ae]n|lady)\b/.test(t)||/(?:女性|女生|少女|女孩|女人)/.test(t);
 const ml=/\b(?:[1-9]boys?|boys?|males?|[1-9]?m[ae]n|guy)\b/.test(t)||/(?:男性|男生|少年|男孩|男人)/.test(t);
 if(f&&!ml)return 'female';if(ml&&!f)return 'male';return '';
}
function qlPickedSet(kind){
 const g=qlGenericCfg();if(!g.on||!Array.isArray(g.sets))return null;
 const pick=g.pick||{};let id=pick[kind];
 if((id==null||id==='')&&kind==='any'){const first=g.sets.find(x=>x&&x.gender==='any');if(first)id=first.id;} // 通用画面默认常驻：没手动选过就自动用第一套
 if(!id||id==='none')return null;
 return g.sets.find(x=>x&&x.id===id&&x.gender===kind)||null;
}
function qlPickedWords(kind){return String(qlPickedSet(kind)?.text||'').trim();}
function qlPickedNegative(kind){return String(qlPickedSet(kind)?.negative||'').trim();}
function qlGenericStatusHtml(){
 const g=qlGenericCfg();
 if(!g.on)return '<div class="ql-gw-status is-off">● 当前：<b>未启用</b>（上面的开关没打开，不会注入任何通用词）</div>';
 const nameOf=k=>{const x=qlPickedSet(k);return x?esc(x.name||'未命名'):'不使用';};
 const warn=qlNameReplaceMode(cfg())==='off'?'<br>⚠ 「角色名处理」现在是关闭的，男 / 女词不会注入，只有「通用画面」会生效。':'';
 const anyLine=g.anyOn===false?'已手动关闭':nameOf('any');
 return '<div class="ql-gw-status is-on">● 当前：<b>已启用</b>（'+(g.position==='front'?'放最前':'放最后')+'）<br>女：'+nameOf('female')+' ｜ 男：'+nameOf('male')+' ｜ 通用画面：'+anyLine+warn+'<br><span class="ql-muted">验证：重新生成一张图，打开详情页看「最终提交给 NAI 的完整提示词」，末尾应有你选的词；配了负面的话，负面提示词里也会带上。</span></div>';
}
function qlWithGenderWords(body,gender){
 if(gender!=='female'&&gender!=='male')return body;
 const text=qlPickedWords(gender);if(!text)return body;
 return qlMergeWords(body,text,qlGenericCfg().position==='front'?'front':'back');
}
function qlWithAnyWords(text){
 if(qlGenericCfg().anyOn===false)return text;
 const w=qlPickedWords('any');if(!w)return text;
 return qlMergeWords(text,w,qlGenericCfg().position==='front'?'front':'back');
}
// 把当前生效的通用词负面（通用画面 + 场景里用到的性别）合并进负面提示词；noGeneric（彩蛋 / Q 版）由调用方跳过。
function qlGenericMergeNegative(negative,kinds){
 const g=qlGenericCfg();if(!g.on)return String(negative||'');
 let out=String(negative||'');
 if(g.anyOn!==false){const n=qlPickedNegative('any');if(n)out=qlMergeWords(out,n,'back');}
 for(const k of (Array.isArray(kinds)?kinds:[])){if(k!=='female'&&k!=='male')continue;const n=qlPickedNegative(k);if(n)out=qlMergeWords(out,n,'back');}
 return out;
}
function qlBindGenericWordsUi(){
 const $q=id=>document.getElementById(id);const box=$q('ql-gw-box');if(!box)return;
 const g=()=>{const s=cfg();if(!s.genericWords||typeof s.genericWords!=='object')s.genericWords={};const o=s.genericWords;if(!Array.isArray(o.sets))o.sets=[];if(!o.pick||typeof o.pick!=='object')o.pick={};if(o.pick['*']&&typeof o.pick['*']==='object'){o.pick={...o.pick['*']};}return o;};
 const KINDS=[['female','女性通用词'],['male','男性通用词'],['any','通用画面（正向，加在主提示词）']];
 const editing={female:null,male:null,any:null};
 const paint=()=>{
  const o=g();
  box.innerHTML=qlGenericStatusHtml()+'<label class="ql-check"><input type="checkbox" id="ql-gw-on" '+(o.on?'checked':'')+'> 启用通用词注入（默认关闭）<b class="ql-check-state'+(o.on?' is-on':'')+'">'+(o.on?'　✓ 已开启':'　已关闭')+'</b></label>'
  +'<label class="ql-check"><input type="checkbox" id="ql-gw-any-on" '+(o.anyOn!==false?'checked':'')+'> 通用画面常驻生效（取消勾选则完全不注入，不影响男 / 女词）<b class="ql-check-state'+(o.anyOn!==false?' is-on':'')+'">'+(o.anyOn!==false?'　✓ 已开启':'　已关闭')+'</b></label>'
  +'<div class="ql-row"><label for="ql-gw-pos">位置</label><select id="ql-gw-pos"><option value="back">放在最后</option><option value="front">放在最前</option></select></div>'
  +KINDS.map(([k,label])=>{
    const sets=o.sets.filter(x=>x&&x.gender===k),pk=o.pick[k];
    const e=editing[k],es=e&&e!=='new'?sets.find(x=>x.id===e):null;
    return '<div class="ql-gw-kind" data-kind="'+k+'"><strong>'+label+'</strong><div class="ql-row"><select data-gw-pick="'+k+'">'
     +'<option value="none"'+(pk==='none'?' selected':'')+'>不使用</option>'
     +sets.map(x=>'<option value="'+esc(x.id)+'"'+(pk===x.id?' selected':'')+'>'+esc(x.name||'未命名')+'</option>').join('')+'</select>'
     +'<button type="button" class="menu_button" data-gw-new="'+k+'">＋新建</button>'+(pk&&pk!=='none'&&sets.some(x=>x.id===pk)?'<button type="button" class="menu_button" data-gw-edit="'+k+'">编辑</button>':'')+'</div>'
     +(e?'<div class="ql-gw-editor"><input data-gw-name="'+k+'" placeholder="词组名称，例如：通用女 / 精致画风" value="'+esc(es?.name||'')+'"><textarea data-gw-text="'+k+'" placeholder="正面词，例如：slim waist, best quality">'+esc(es?.text||'')+'</textarea><textarea data-gw-neg="'+k+'" placeholder="负面词（可留空），例如：extra fingers, bad anatomy">'+esc(es?.negative||'')+'</textarea><div class="ql-row"><button type="button" class="menu_button ql-primary" data-gw-save="'+k+'">保存</button>'+(es?'<button type="button" class="menu_button" data-gw-del="'+k+'">删除</button>':'')+'<button type="button" class="menu_button" data-gw-cancel="'+k+'">取消</button></div></div>':'')
     +'</div>';}).join('');
  $q('ql-gw-pos').value=o.position==='front'?'front':'back';
  $q('ql-gw-on').onchange=()=>{g().on=$q('ql-gw-on').checked;save();paint();};
  $q('ql-gw-any-on').onchange=()=>{g().anyOn=$q('ql-gw-any-on').checked;save();paint();};
  $q('ql-gw-pos').onchange=()=>{g().position=$q('ql-gw-pos').value==='front'?'front':'back';save();paint();};
  box.querySelectorAll('[data-gw-pick]').forEach(sel=>sel.onchange=()=>{const o=g(),k=sel.dataset.gwPick;o.pick[k]=sel.value;save();paint();});
  box.querySelectorAll('[data-gw-new]').forEach(b=>b.onclick=()=>{editing[b.dataset.gwNew]='new';paint();});
  box.querySelectorAll('[data-gw-edit]').forEach(b=>b.onclick=()=>{const k=b.dataset.gwEdit;editing[k]=g().pick[k]||'new';paint();});
  box.querySelectorAll('[data-gw-cancel]').forEach(b=>b.onclick=()=>{editing[b.dataset.gwCancel]=null;paint();});
  box.querySelectorAll('[data-gw-save]').forEach(b=>b.onclick=()=>{
   const k=b.dataset.gwSave,o=g(),name=box.querySelector('[data-gw-name="'+k+'"]').value.trim()||'未命名',text=box.querySelector('[data-gw-text="'+k+'"]').value.trim(),neg=box.querySelector('[data-gw-neg="'+k+'"]').value.trim();
   if(!text)return;let item=editing[k]!=='new'?o.sets.find(x=>x.id===editing[k]):null;
   if(item){item.name=name;item.text=text;item.negative=neg;}else{item={id:'gw-'+Math.random().toString(36).slice(2,9),name,gender:k,text,negative:neg};o.sets.push(item);o.pick[k]=item.id;}
   editing[k]=null;save();paint();});
  box.querySelectorAll('[data-gw-del]').forEach(b=>b.onclick=()=>{const k=b.dataset.gwDel,o=g(),id=editing[k];o.sets=o.sets.filter(x=>x.id!==id);if(o.pick[k]===id)delete o.pick[k];editing[k]=null;save();paint();});
 };
 paint();
}
function qlReplaceCharacterNames(prompt,context=getContext(),opts={}){
 prompt=qlSplitKind(prompt).prompt;
 prompt=String(prompt??'').replace(/（/g,'(').replace(/）/g,')'); // 全角括号当半角处理，否则括号组认不出来
 const s=cfg(),none={text:prompt,rest:prompt,characters:[],missing:[]};
 if(qlNameReplaceMode(s)==='off')return none;
 // 注意：「模型自写」模式不需要在这里特殊处理——那个模式下甲类角色本来就不写名字，只写
 // (1boy:1.2, 外貌…) 这种无名括号，下面的逻辑本来就会把它当"没写名字的人物"处理，一样会
 // 参与 NAI 多角色拆分；强行在这里整体跳过反而会连"试画"、B类/无名人物拆分一起弄坏。
 const entries=(s.characters||[]).filter(x=>x&&typeof x==='object'&&String(x.appearance||'').trim()&&String(x.name||'').trim());
 const cardKey=context?.characterId==null?'':String(context.characterId);
 const cardAvatar=String(context?.characters?.[context?.characterId]?.avatar||'');
 const userName=qlNormName(context?.name1||'');
 const groupOf=e=>{
  if(e.characterKey==='__user__')return 2;
  if(e.characterKey==null||e.characterKey==='')return 1;
  return qlEntryMatchesCard(e,cardKey,cardAvatar)?0:3;
 };
 const index=new Map(),activeUser=qlActiveUserEntry(s,context?.name1||'');
 for(const e of entries){
  // 用户外貌：提示词里明确写了它自己的名字（如 孙二牛:1.2）就照样替换，哪怕当前 persona 不是这个人（比如拉回旧图重 roll）；
  // 只有「当前用户名」这个叫法，才只对应当前 persona 那一条。
  const names=String(e.name).split('|').map(qlNormName).filter(Boolean);
  if(e.characterKey==='__user__'&&userName&&e===activeUser)names.push(userName);
  for(const n of names){const g=groupOf(e);const old=index.get(n);if(!old||g<old.g)index.set(n,{e,g});}
 }
 // 作品库兜底：角色词库里没有的名字，再去作品库（同人角色名→Danbooru标准tag）查一次。
 // 优先级永远比角色词库低（index 里已有就不会走到这里），同一条目多次命中要复用同一个合成对象，
 // 不然后面的 used.has(hit.e) 去重会失效，同一个角色被拆成两个人物。
 const workIndex=qlWorkLibraryIndex(s),workSynth=new Map();
 const qlWorkHit=core=>{
  const we=core?workIndex.get(qlNormName(core)):null;if(!we)return null;
  let syn=workSynth.get(we);
  if(!syn){syn={name:we.name,appearance:we.canonical,characterKey:'__worklib__'};workSynth.set(we,syn);}
  return {e:syn,g:99};
 };
 const globalCtx=qlSplitTags(prompt).filter(t=>!qlUnwrapGroup(t)).join(', ');
 const used=new Set(),inline=[],restItems=[],persons=[],missing=[],noLook=[];
 const strip=qlMissingAction()!=='go';let dropped=0;
 const hasCjk=x=>/[㐀-鿿豈-﫿]/.test(x);
 // 外貌词自带 1.2::…:: 权重时不能再外包一层，否则变成嵌套权重。
 const wrap=(text,weight)=>weight!=null&&weight!==1&&!text.includes('::')?weight+'::'+text+'::':text;
 const PERSON_HEAD=/^(?:\d\s*)?(?:adult\s+|mature\s+)?(?:girl|boy|other|wom[ae]n|m[ae]n|female|male)$/i;
 const pushPlain=t=>{inline.push(t);restItems.push({t,p:null});};
 for(const tag of qlSplitTags(prompt)){
  // 先按“整个 tag 就是名字”处理；不行再看是不是 (名字:权重, 其他词…) 的括号组。
  let {core,weight,wrapped}=qlParseNameTag(tag),extras=[],group=null;
  let hit=core?(index.get(qlNormName(core))||qlWorkHit(core)):null;
  if(!hit){
   group=qlUnwrapGroup(tag);
   if(group&&group.length){
    const first=qlParseNameTag(group[0]);
    const h=first.core?(index.get(qlNormName(first.core))||qlWorkHit(first.core)):null;
    if(h){hit=h;core=first.core;weight=first.weight;extras=group.slice(1);}
    else if(first.wrapped&&/\(/.test(first.core)){
     // 必须带"(作品名)"这种后缀才当成人物处理——像 2::chibi only:: 这种纯风格/效果 tag
     // 也是标准的 N::text:: 写法，但没有这个后缀，不能当角色拆出来单独成一个 character prompt。
     // 世界书/模型自己已经按 1.2::英文名(作品名):: 这种标准 NAI 写法把名字处理好了——
     // 哪怕角色词库和作品库都没这个名字（比如同人/联动角色没收进作品库），这条 tag 本身
     // 已经是现成的、能直接当角色提示词用的内容，不算"缺词条"，不能丢掉，也不用弹窗提醒。
     const person={named:false,tags:group};persons.push(person);
     inline.push(tag);restItems.push({t:tag,p:person});continue;
    }
    else if(first.core&&!/[,，]/.test(first.core)&&((hasCjk(first.core)&&first.weight!=null)||(group.length>=2&&/^[A-Z]/.test(first.core)&&!PERSON_HEAD.test(first.core)&&PERSON_HEAD.test(qlParseNameTag(group[1]).core)))){
     // 中文名必须带「名字:权重」这种写法才当成人名检测（first.weight!=null）——否则像
     // "{character 1张着嘴，尾巴摇摆…}"这种括号组第一项其实是"占位词+中文质量词/动作描述"的长句，
     // 并不是人名，只因为里面混了几个中文字就被当成"未登记人名"整条砍掉，这是误伤的根源。
     // 另一条"首字母大写的英文名 + 紧跟 1boy/1girl"写法不受影响，继续按原样检测。
     missing.push(first.core);
     // 去掉模式：词库外的名字丢掉，括号里其余的 tag（外貌、表情、动作…）仍然算这个人物
     if(strip){
      dropped++;
      const person={named:false,tags:group.slice(1)};persons.push(person);
      if(!person.tags.some(x=>PERSON_HEAD.test(qlParseNameTag(x).core)||/\bhair\b|\beyes\b/i.test(x)))noLook.push(first.core);
      for(const x of person.tags){inline.push(x);restItems.push({t:x,p:person});}
      continue;
     }
    }else if(first.core&&PERSON_HEAD.test(first.core)){
     // 没写名字的人物括号 (1boy:1.2, 外貌…)：同样是一个人物，稍后和名单内的人物一起处理
     const person={named:false,tags:group};persons.push(person);
     inline.push(tag);restItems.push({t:tag,p:person});continue;
    }
   }else if(wrapped&&core&&/\(/.test(core)){
    // 顶层没有外层括号，直接整条写成 1.2::英文名(作品名):: 的情况，同样当成一个现成人物。
    // 同样要求带"(作品名)"后缀，纯风格/效果 tag（比如 2::chibi only::）没有括号，不会走到这里，
    // 留在公共提示词里，不会被错拆成单独的角色分区。
    const person={named:false,tags:[tag]};persons.push(person);
    inline.push(tag);restItems.push({t:tag,p:person});continue;
   }
   // 注：这里原来还有一条"裸中文 tag（没有括号也没有权重，比如直接写 黑长直、校园泳装）一律当成
   // 未登记人名砍掉"的规则，已经去掉——纯语法上根本分不出这是人名还是用户手打的中文外貌/场景词，
   // 之前会把后者也一起误杀。人名检测只保留上面"(名字:权重, 其他词…)"这种带括号的明确写法；
   // 裸打的中文词会落到下面 pushPlain，原样放进提示词，不再提示"缺词条"也不会被砍。
  }
  if(!hit){pushPlain(tag);continue;}
  if(used.has(hit.e))continue;
  used.add(hit.e);
  const text=qlApplyConditional(qlEffectiveAppearance(hit.e),extras.join(', ')+', '+globalCtx).trim().replace(/[,，\s]+$/,'');
  // 世界书让模型"判定成A类/甲类后只写名字，外貌交给插件注入"，但模型经常听不进去——自检链里判完
  // 类型，写正文tag时又习惯性地把这个角色的外貌（发色/瞳色等）在名字后面重新写一遍，跟马上要注入的
  // text 完全重复。不指望模型完全听话，这里兜底去重：按去标点大小写后逐条比对 extras 和 text，
  // 撞上的直接从 extras 里丢掉，服装/表情/动作这些非外貌词不受影响。
  const appearanceTagSet=new Set(qlSplitTags(text).map(t=>qlNormName(qlParseNameTag(t).core)).filter(Boolean));
  if(appearanceTagSet.size)extras=extras.filter(x=>!appearanceTagSet.has(qlNormName(qlParseNameTag(x).core)));
  const body=[wrap(text,weight),...extras].filter(Boolean).join(', ');
  const gender=qlDetectGender(hit.e);
  const person={named:true,key:String(hit.e.name).split('|')[0].trim(),body,text,weight,extras,gender,slot:inline.length};
  persons.push(person);inline.push(body);
 }
 const missingUnique=[...new Set(missing)];
 if(missingUnique.length&&!opts.silent)qlWarnMissingNames(missingUnique,strip);
 if(noLook.length&&!opts.silent){const w='「'+[...new Set(noLook)].join('、')+'」不在词库里，括号里也没写外貌（没有人数性别词和发色瞳色），这个人物会被随机画。可以在「词库 → 角色词条库」给他加一条最简词条，比如 1boy, black short hair。';console.warn('[拾帧] '+w);try{window.toastr?.warning(w,'拾帧',{timeOut:9000});}catch{}}
 const restAll=restItems.map(x=>x.t).join(', ');
 if(!used.size&&!(qlNameReplaceMode(s)==='characters'&&persons.length>=2)){const t=dropped?restAll:prompt;return {...none,text:t,rest:t,missing:missingUnique};}
 const named=persons.filter(x=>x.named);
 // 多角色：至少两个人物括号（名单内的、没写名字的原创角色都算）→ 一起变成 NAI 角色提示词，主提示词只留公共部分。
 // 只有一个人物时直接合在主提示词里，不拆。
 const useChars=qlNameReplaceMode(s)==='characters'&&persons.length>=2;
 const restTags=useChars?restItems.filter(x=>!x.p).map(x=>x.t):restItems.map(x=>x.t);
 let characters=[];
 if(useChars){
  characters=persons.map((p,i)=>{
   if(p.named){const {head,rest}=qlNaiCharSplit(qlSplitTags(p.text),p.gender);return {key:p.key,prompt:[head,wrap(rest.join(', '),p.weight),...p.extras].filter(Boolean).join(', '),gender:p.gender};}
   const g=qlDetectGender({appearance:p.tags.join(', ')});
   const {head,rest}=qlNaiCharSplit(p.tags,g);
   return {key:'人物'+(i+1),prompt:[head,...rest].filter(Boolean).join(', '),gender:g};
  });
 }
 // 人数标签按人物数量校对（所有人物性别都认得出来时）
 let restFixed=restTags;
 if(useChars&&characters.every(c=>c.gender==='female'||c.gender==='male'))restFixed=qlFixCountTags(restTags,characters.map(c=>c.gender));
 // 不拆角色（单人或 inline 模式）：性别已知而提示词里没有任何人数 / 性别标签时，补 1boy / 1girl（单人再补 solo），否则 NAI 默认画女生。
 if(!useChars&&persons.length){
  const gs=persons.map(p=>p.gender||(p.named?'':qlDetectGender({appearance:(p.tags||[]).join(', ')})));
  if(gs.every(g=>g==='female'||g==='male')&&!/(?:^|[\s,(:])[1-9]?\s*(?:girls?|boys?|wom[ae]n|m[ae]n)(?![A-Za-z])/i.test(inline.join(', '))){
   const nF=gs.filter(g=>g==='female').length,nM=gs.filter(g=>g==='male').length,pre=[];
   if(nF)pre.push(nF===1?'1girl':nF+'girls');if(nM)pre.push(nM===1?'1boy':nM+'boys');
   if(persons.length===1&&!/(?:^|[\s,])solo(?![A-Za-z])/i.test(inline.join(', ')))pre.push('solo');
   inline.unshift(...pre);restFixed=[...pre,...restFixed];
  }
 }
 const restText=restFixed.join(', ');
 // 通用词：画面里的人全是同一性别 → 只在公共区写一遍；男女混合（或认不出性别）→ 各自写进自己的角色提示词。
 const kinds=new Set((useChars?characters:named).map(c=>c.gender).filter(Boolean));
 if(/\b(?:[1-9]girls?|girls?|females?|[1-9]?wom[ae]n)\b/i.test(restText))kinds.add('female');
 if(/\b(?:[1-9]boys?|boys?|males?|[1-9]?m[ae]n)\b/i.test(restText))kinds.add('male');
 let common='';
 if(kinds.size===1){common=qlPickedWords([...kinds][0]);}
 else if(kinds.size>1){
  if(useChars){for(const c of characters)c.prompt=qlWithGenderWords(c.prompt,c.gender);}
  else{for(const c of named){c.body=qlWithGenderWords(c.body,c.gender);inline[c.slot]=c.body;}}
  return {text:inline.join(', '),rest:restText,characters,missing:missingUnique,common:'',kinds:[...kinds]};
 }
 return {text:inline.join(', '),rest:restText,characters,missing:missingUnique,common,kinds:[...kinds]};
}
// NAI V4 角色提示词以 girl / boy / other 开头（不带数字）：1girl→girl、1boy→boy，保留权重；去掉 solo；开头词缺失且性别已知时补上。
function qlNaiCharSplit(tags,gender){
 const rest=[];let head='';
 for(const t of tags){
  const {core,weight}=qlParseNameTag(t);
  if(/^solo$/i.test(core))continue;
  const mw=/^1\s*(wom[ae]n|m[ae]n)$/i.exec(core);
  if(mw){const w=mw[1].toLowerCase();rest.push(weight!=null&&weight!==1?weight+'::'+w+'::':w);continue;}
  const m=/^(?:1\s*)?(girl|boy|other)$/i.exec(core);
  if(m&&!head){const w=m[1].toLowerCase();head=weight!=null&&weight!==1?weight+'::'+w+'::':w;continue;}
  // 括号拆开后，第一项 adult man:1.2 这种裸权重 NAI 不认，改成 1.2::adult man::
  const bw=!/::|[()]/.test(t)&&!/^(?:source|target|mutual)#/i.test(t)?/^(.+?)\s*:\s*(-?\d+(?:\.\d+)?)$/.exec(t):null;
  rest.push(bw?bw[2]+'::'+bw[1].trim()+'::':t);
 }
 if(!head&&(gender==='female'||gender==='male'))head=gender==='female'?'girl':'boy';
 return {head,rest};
}
// 主提示词里的人数标签与人物括号数不一致时，按人物括号重写（如 2girls → 1girl, 1boy）；没有人数标签就补在最前。
function qlFixCountTags(tags,genders){
 const nF=genders.filter(g=>g==='female').length,nM=genders.filter(g=>g==='male').length;
 const label=(n,w)=>n===1?'1'+w:n+w+'s';
 const want=[];if(nF)want.push(label(nF,'girl'));if(nM)want.push(label(nM,'boy'));
 const kindOf=w=>/^(?:girl|wom[ae]n)$/i.test(w)?'girl':'boy';
 const CNT=/^(\d{1,2})\s*(girl|boy|wom[ae]n|m[ae]n)s?$/i;
 const isCount=t=>CNT.test(qlTagCore(t));
 let have={girl:0,boy:0};
 for(const t of tags){const m=CNT.exec(qlTagCore(t));if(m)have[kindOf(m[2])]+=Number(m[1]);}
 if(have.girl===nF&&have.boy===nM)return tags;
 const out=[];let placed=false;
 for(const t of tags){
  if(isCount(t)){if(!placed){out.push(...want);placed=true;}continue;}
  out.push(t);
 }
 if(!placed)out.unshift(...want);
 return out;
}
// 彩蛋标记：提示词开头写 [彩蛋]（或【彩蛋】），拾帧按「彩蛋」单独配置的组合和尺寸生图；状态栏里的图按「状态栏」配置。
function qlSplitKind(prompt){const t=String(prompt??''),m=/^\s*[\[【]\s*彩蛋\s*[\]】]\s*[,，、:：]?\s*/.exec(t);return m?{kind:'egg',prompt:t.slice(m[0].length)}:{kind:'',prompt:t};}
// 正文 / 状态栏 / 彩蛋 各自的 组合 + 尺寸：角色卡绑定优先，其次通用预设；状态栏/彩蛋没设就跟随正文。
const QL_KIND_KEYS={body:{bCombo:'combinationIndex',gCombo:'globalComboIndex',size:'bodySize'},statusbar:{bCombo:'sbComboIndex',gCombo:'sbComboIndex',size:'sbSize'},egg:{bCombo:'eggComboIndex',gCombo:'eggComboIndex',size:'eggSize'},phone:{bCombo:'phoneComboIndex',gCombo:'phoneComboIndex',size:'phoneSize'}};
function qlKindSettings(kind,s,binding=null){
 const comboOk=v=>{const n=Number(v);return Number.isInteger(n)&&n>=0&&s.combinations[n]?n:-1;};
 const sizeOk=v=>/^\d+x\d+$/.test(String(v||''))?String(v):'';
 const pick=(k)=>{const K=QL_KIND_KEYS[k];const c=comboOk(binding?.[K.bCombo]);const cg=c>=0?c:comboOk(s[K.gCombo]);const z=sizeOk(binding?.[K.size])||sizeOk(s[K.size]);return {combo:cg,size:z};};
 const body=pick('body'),me=kind==='egg'?pick('egg'):kind==='statusbar'?pick('statusbar'):kind==='phone'?pick('phone'):body;
 return {comboIndex:me.combo>=0?me.combo:body.combo,size:me.size||body.size,ownCombo:me.combo>=0&&me!==body};
}
// 正文/状态栏 V5 整页漫画总开关：只看「bodyMangaV5」是否打开 + 当前模型是不是 V5；
// 世界书那边有没有真的配合教会主创作模型新格式是另一回事（qlSyncBodyMangaWorldEntry 负责），
// 这里只管"这次生图要不要按 mangaV5 规则处理提示词/跳过人名检测"。
function qlBodyMangaV5Active(){const s=cfg();return !!s.bodyMangaV5&&/^nai-diffusion-5-/i.test(String(s.naiModel||''));}
// 世界书/小剧场都只是"教"模型写这套结构化格式，模型不一定真的听话——如果它压根没照着写
// （比如直接用回了老的逗号 tag），再按 mangaV5 的方式处理（跳过画师串/角色名替换/人名检测、
// 负面留空）反而是错的：既丢了画风（画师串），又放过了没登记的人名。这里先检测一下output
// 里有没有真的出现 <image>/@panel 这两个格式自带的标记，只有真像这套格式时才按 mangaV5 处理，
// 否则原样回落到跟没开 mangaV5 一样的正常处理（画师串/角色名替换/人名检测全部照常跑）。
function qlLooksLikeMangaV5Prompt(text){const t=String(text||'');return /<image>/i.test(t)&&/@panel\b/i.test(t);}
function resolveChatImageGeneration(prompt, context=getContext(), kindHint=''){
 const sk=qlSplitKind(prompt);prompt=sk.prompt;const kind=sk.kind||kindHint,s=cfg();
 const characterId=context?.characterId==null?'':String(context.characterId);
 const cards=getCharacterCards(),ch=characterId!==''?cards[Number(characterId)]:null;
 const characterName=String(ch?.name||ch?.avatar||context?.name2||'').trim();
 const binding=findCharacterBinding(characterId,characterName,s);
 const ks=qlKindSettings(kind,s,binding),comboIndex=ks.comboIndex;
 const gen=qlResolveWithNames(prompt,context,text=>resolveCombinationGeneration(text,comboIndex,s),{noGeneric:kind==='egg'});
 // 正文/状态栏 V5 整页漫画：提示词本来就是主创作模型照世界书规范直接吐出来的
 // <image>@page/@panel/@character…</image> 结构化长文本，不能再走上面角色名替换/通用词合并
 // 那套给"扁平逗号 tag"设计的处理——会把这段多行结构拆散，甚至把质量词/画师串塞进 <image> 内部；
 // 负面也强制留空，排除词已经按格式约定写进文本自己的 @negative 段里了。只对正文(kind==='')
 // 和状态栏(kind==='statusbar')生效，彩蛋和小剧场各自已有自己的 mangaV5 判断，不受这个开关影响。
 if((kind===''||kind==='statusbar')&&qlBodyMangaV5Active()&&qlLooksLikeMangaV5Prompt(prompt)){
  // 画师串（preset.positive）之前整段被扔掉了——其实上面 qlResolveWithNames 已经按正常流程
  // 算出来过一次，这里重新拼回去，不是另找一套逻辑；gen.preset 就是那次算出来的那个。
  gen.prompt=[gen.preset?.positive,prompt].filter(Boolean).join(', ');gen.negative='';
 }
 return {...gen,kind,sizeOverride:ks.size,bindingApplied:!!binding&&Number(binding.combinationIndex)>=0,globalApplied:!binding&&Number(s.globalComboIndex??-1)>=0};
}
// 角色名替换 + 组合解析：无论用哪种配置（默认/全局/绑定/临时/取景），正文提示词都先做名字替换。
// 拆成 NAI 多角色时：主提示词只保留未被替换的 tag（含画师串），每个角色的外貌词单独作为角色提示词。
function qlResolveWithNames(prompt,context,resolveFn,opts={}){
 const sk0=qlSplitKind(prompt);prompt=sk0.prompt;const noGeneric=sk0.kind==='egg'||!!opts.noGeneric; // 彩蛋多是 Q 版 / 搞怪图：不注入体型通用词，否则容易被拉回正常比例
 const nr=qlReplaceCharacterNames(prompt,context);
 const withCommon=t=>noGeneric?t:qlMergeWords(qlWithAnyWords(t),nr.common||'',qlGenericCfg().position==='front'?'front':'back');
 const base=resolveFn(withCommon(nr.text));
 let naiPromptData=null;
 if(nr.characters.length&&qlNameReplaceMode(cfg())==='characters'){
  const split=resolveFn(withCommon(nr.rest));
  naiPromptData={basePrompt:split.prompt,characters:nr.characters};
 }
 const negative=noGeneric?base.negative:qlGenericMergeNegative(base.negative,nr.kinds);
 return {...base,negative,naiPromptData};
}
async function requestWithActiveSettings(prompt, negativeOverride){
 const resolved=resolveActiveGeneration(prompt,negativeOverride);
 return requestImage(resolved.prompt,resolved.negative,resolved.vibe);
}

// ===== Vibe 池（独立单条 Vibe）+ 分组引用 =====
// 数据模型：
//   s.vibePool = [{id,name,image,raw,identifier,type,informationExtracted,strength,source,sourceName,thumb,imageState,createdAt}]
//   s.vibes    = [{id,name,refs:[{poolId,strength,informationExtracted}],...}]   分组只存“引用”
// 为兼容旧的发送/快照/导出代码，分组上挂了一个不可枚举的运行时属性 entries / hasPayload（不会写进设置文件）。
// imageState：keep 保留 / hide 隐藏（数据仍在，只是不显示不导出）/ replace 已替换（thumb 是用户换上的图）/ delete 已删除。
// 无论哪种状态都只影响展示用的 thumb，绝不触碰 image / raw 里的编码数据。
const QL_VIBE_ENCODE_MODELS=[['nai-diffusion-4-5-full','V4.5 Full'],['nai-diffusion-4-5-curated','V4.5 Curated'],['nai-diffusion-4-full','V4 Full'],['nai-diffusion-4-curated','V4 Curated']];
function qlUid(){return Math.random().toString(36).slice(2,9)+Date.now().toString(36).slice(-4);}
function qlVibeIsImageB64(v){return typeof v==='string'&&/^(?:iVBOR|\/9j\/|UklGR|R0lGOD)/.test(v.replace(/^data:[^,]*,/,'').slice(0,8));}
function qlVibeImgUrl(b){
 if(!b)return '';
 if(/^data:/i.test(b))return b;
 const h=b.slice(0,5);
 return 'data:'+(h.startsWith('/9j/')?'image/jpeg':h.startsWith('UklGR')?'image/webp':h.startsWith('R0lGO')?'image/gif':'image/png')+';base64,'+b;
}
function qlVibeEntryHasEncoding(entry){
 if(!entry)return false;
 if(typeof entry.image==='string'&&entry.image.replace(/\s+/g,'').length>160&&!qlVibeIsImageB64(entry.image))return true;
 try{return !!extractUsableVibe(entry.raw||entry)?.image;}catch{return false;}
}
function qlVibeMaterialize(group,s){
 const pool=Array.isArray(s.vibePool)?s.vibePool:[];
 return (group.refs||[]).map(ref=>{
  const p=pool.find(x=>x&&x.id===ref.poolId);
  if(!p)return null;
  const {thumb,imageState,...rest}=p;
  return {...rest,poolId:p.id,strength:Number(ref.strength??p.strength??0.6),informationExtracted:Number(ref.informationExtracted??p.informationExtracted??1)};
 }).filter(Boolean);
}
function qlVibeAttach(s){
 for(const g of s.vibes){
  if(!g||typeof g!=='object'||!Array.isArray(g.refs))continue;
  if(Object.getOwnPropertyDescriptor(g,'entries')?.get)continue;
  delete g.entries;delete g.hasPayload;
  Object.defineProperty(g,'entries',{configurable:true,enumerable:false,get(){return qlVibeMaterialize(g,extension_settings[EXT]||s);}});
  Object.defineProperty(g,'hasPayload',{configurable:true,enumerable:false,get(){return g.entries.some(qlVibeEntryHasEncoding);}});
 }
}
// 旧 entry → 池条目。不丢任何字段：未知字段原样保留在池条目上。
function qlVibeEntryToPool(entry,source,sourceName){
 const {strength,informationExtracted,thumb:oldThumb,thumbnail,...rest}=entry||{};
 const item={...rest};
 let thumb=typeof oldThumb==='string'&&oldThumb?oldThumb:(typeof thumbnail==='string'&&thumbnail?thumbnail:'');
 if(qlVibeIsImageB64(item.image)){
  // 旧版导入官网文件时，entry.image 存的是“原图”而不是编码：把它挪到展示用的 thumb，编码仍在 raw.encodings 里。
  if(!thumb)thumb=qlVibeImgUrl(item.image);
  if(item.raw&&item.raw.encodings&&typeof item.raw.encodings==='object'&&Object.keys(item.raw.encodings).length)item.image='';
 }
 item.id=qlUid();
 item.name=String(item.name||item.title||item.label||item.filename||item.raw?.name||item.raw?.title||item.raw?.label||'未命名 Vibe');
 item.strength=Number.isFinite(Number(strength))?Number(strength):0.6;
 item.informationExtracted=Number.isFinite(Number(informationExtracted))?Number(informationExtracted):1;
 item.source=item.source||source||'import';
 item.sourceName=item.sourceName||sourceName||'';
 item.thumb=thumb;
 item.imageState=thumb?'keep':'none';
 item.createdAt=item.createdAt||Date.now();
 return item;
}
function qlVibePoolKey(entry){
 const img=String(entry?.image||''),enc=entry?.raw?.encodings?JSON.stringify(entry.raw.encodings).length+':'+JSON.stringify(entry.raw.encodings).slice(-80):'';
 return img.length+':'+img.slice(-64)+'|'+enc;
}
function qlVibeDupGroups(s){const m=new Map();for(const p of s.vibePool||[]){const k=qlVibePoolKey(p);if(k.length<=8)continue;if(!m.has(k))m.set(k,[]);m.get(k).push(p);}return [...m.values()].filter(a=>a.length>1);}
function qlVibeMergeDups(s){let removed=0;for(const arr of qlVibeDupGroups(s)){const keep=arr[0];for(const d of arr.slice(1)){for(const g of s.vibes||[]){const refs=g.refs||[];const hasKeep=refs.some(r=>r.poolId===keep.id);g.refs=hasKeep?refs.filter(r=>r.poolId!==d.id):refs.map(r=>r.poolId===d.id?{...r,poolId:keep.id}:r);}s.vibePool=s.vibePool.filter(x=>x.id!==d.id);removed++;}}return removed;}
function qlVibeAddToPool(s,entry,source,sourceName,append=false){
 if(!Array.isArray(s.vibePool))s.vibePool=[];
 const key=qlVibePoolKey(entry);
 if(key.length>8){const dup=s.vibePool.find(p=>qlVibePoolKey(p)===key);if(dup)return {item:dup,created:false};}
 const item=qlVibeEntryToPool(entry,source,sourceName);
 if(append)s.vibePool.push(item);else s.vibePool.unshift(item);
 return {item,created:true};
}
function qlVibeMigrate(s){
 if(!Array.isArray(s.vibePool))s.vibePool=[];
 let changed=false;
 for(const g of s.vibes){
  if(!g||typeof g!=='object')continue;
  const own=Object.getOwnPropertyDescriptor(g,'entries');
  if(Array.isArray(g.refs)&&!(own&&'value' in own&&Array.isArray(own.value)))continue;
  const refs=Array.isArray(g.refs)?g.refs:[];
  if(own&&Array.isArray(own.value)){
   for(const entry of own.value){
    if(!entry||typeof entry!=='object')continue;
    const pooled=qlVibeAddToPool(s,entry,'legacy',g.name||'',true);
    refs.push({poolId:pooled.item.id,strength:Number.isFinite(Number(entry.strength))?Number(entry.strength):0.6,informationExtracted:Number.isFinite(Number(entry.informationExtracted))?Number(entry.informationExtracted):1});
   }
  }
  g.refs=refs;g.vibeVersion=2;g._vibeMigrationVersion=1;
  delete g.entries;delete g.hasPayload;
  changed=true;
 }
 qlVibeAttach(s);
 return changed;
}
// ---- 图片工具 ----
function qlLoadImageSrc(src){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('无法读取这张图片'));img.src=src;});}
function qlReadFileDataUrl(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result||''));r.onerror=()=>reject(new Error('读取文件失败'));r.readAsDataURL(file);});}
function qlImageToCanvas(img,maxSide){
 const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,k=Math.min(1,maxSide/Math.max(w,h));
 const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
 const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);return c;
}
async function qlMakeThumbFromDataUrl(dataUrl){const img=await qlLoadImageSrc(dataUrl);return qlImageToCanvas(img,256).toDataURL('image/jpeg',0.8);}
async function qlVibeShrinkThumbs(){
 const s=cfg();let changed=false;
 for(const p of s.vibePool||[]){
  if(typeof p.thumb==='string'&&p.thumb.length>90000){try{p.thumb=await qlMakeThumbFromDataUrl(p.thumb);changed=true;}catch{}}
 }
 if(changed){save();qlRenderVibeArea();}
}
function qlBytesToB64(bytes){let out='';for(let i=0;i<bytes.length;i+=0x8000)out+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));return btoa(out);}
async function qlSha256Hex(text){try{const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,'0')).join('');}catch{return (qlUid()+qlUid()+qlUid()+qlUid()).padEnd(64,'0').slice(0,64);}}
// ---- 图片 → Vibe 编码（NovelAI /ai/encode-vibe）----
async function qlEncodeVibeRequest(imageB64,informationExtracted,model){
 const c=cfg(),third=c.provider==='novelai-thirdparty';
 const key=third?(c.naiThirdKey||''):(c.naiApiKey||'');
 if(!key)throw new Error(third?'请先填写 NAI 第三方 API Key。':'请先填写 NovelAI 官网 Key（设置页）。');
 let base=third?String(c.naiThirdEndpoint||'').replace(/\/$/,''):'https://image.novelai.net';
 if(third&&!base)throw new Error('请先填写 NAI 第三方 API 地址。');
 base=base.replace(/\/ai\/generate-image$/i,'');
 const res=await fetch(base+'/ai/encode-vibe',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},body:JSON.stringify({image:imageB64,information_extracted:informationExtracted,model})});
 if(!res.ok){const t=await res.text().catch(()=> '');throw new Error('编码请求失败（HTTP '+res.status+'）：'+t.slice(0,200));}
 const buf=new Uint8Array(await res.arrayBuffer());
 let b64='';
 const asText=new TextDecoder().decode(buf.subarray(0,Math.min(buf.length,200000))).trim();
 if(buf.length&&(asText.startsWith('{')||asText.startsWith('"'))){
  try{const j=JSON.parse(new TextDecoder().decode(buf));const v=typeof j==='string'?j:(j.encoding||j.vibe||j.data||j.image||'');if(typeof v==='string')b64=v.replace(/^data:[^,]*,/,'').replace(/\s+/g,'');}catch{}
 }
 if(!b64&&/^[A-Za-z0-9+/=\s]+$/.test(asText)&&asText.length>160&&asText.length===buf.length)b64=asText.replace(/\s+/g,'');
 if(!b64)b64=qlBytesToB64(buf);
 if(b64.length<160)throw new Error('编码结果过短，可能不是有效的 Vibe 编码。');
 return b64;
}
async function qlEncodeFileToVibe(file,{name,model,informationExtracted,strength}){
 const dataUrl=await qlReadFileDataUrl(file);
 const img=await qlLoadImageSrc(dataUrl);
 const png=qlImageToCanvas(img,1536).toDataURL('image/png');
 const info=Math.max(0.01,Math.min(1,Number(informationExtracted)||1));
 const enc=await qlEncodeVibeRequest(png.replace(/^data:[^,]*,/,''),info,model);
 const hash=await qlSha256Hex(enc.slice(0,4096)+model+info);
 const label=name||file.name.replace(/\.[^.]+$/,'')||'图片 Vibe';
 const raw={identifier:'novelai-vibe-transfer',version:1,type:'encoding',id:qlUid(),name:label,createdAt:Math.floor(Date.now()/1000),importInfo:{model,information_extracted:info,strength:Number(strength)||0.6},encodings:{[vibeModelKey(model)]:{[hash]:{encoding:enc,params:{information_extracted:info}}}}};
 const thumb=qlImageToCanvas(img,256).toDataURL('image/jpeg',0.8);
 return {name:label,image:'',raw,identifier:'novelai-vibe-transfer',type:'encoding',strength:Number(strength)||0.6,informationExtracted:info,thumb,source:'encode',sourceName:file.name,encodeModel:model};
}
// ---- 渲染 ----
function qlVibeThumbHtml(p){
 const st=p.imageState||(p.thumb?'keep':'delete');
 if(st==='hide')return '<div class="ql-vthumb is-empty" title="原图已隐藏">原图已隐藏</div>';
 if((st==='keep'||st==='replace')&&p.thumb)return '<div class="ql-vthumb"><img src="'+esc(p.thumb)+'" alt=""></div>';
 return '<div class="ql-vthumb is-empty">'+(st==='delete'?'原图已删除':'无原图')+'</div>';
}
function qlVibeStateLabel(p){const st=p.imageState||(p.thumb?'keep':'delete');return {keep:'原图：保留',hide:'原图：隐藏',replace:'原图：已替换',delete:'原图：已删除',none:'原图：无'}[st]||'原图：无';}
function qlVibeSourceLabel(p){return {import:'导入',encode:'图片编码',legacy:'旧数据迁移',manual:'手动'}[p.source]||'导入';}
function qlVibeEncodeBadge(p){
 const ok=qlVibeEntryHasEncoding(p);
 const keys=p.raw?.encodings&&typeof p.raw.encodings==='object'?Object.keys(p.raw.encodings):[];
 return '<span class="ql-vibe-state '+(ok?'is-ready':'is-missing')+'">'+(ok?'已编码'+(keys.length?' · '+esc(keys.join('/')):''):'缺少编码')+'</span>';
}
function qlVibeCardHtml(p,{actions='',extra='',pick=''}={}){
 return '<div class="ql-vcard'+(pick?' has-pick':'')+'">'+pick+qlVibeThumbHtml(p)+'<div class="ql-vcard-main"><strong class="ql-vcard-name">'+esc(p.name||'未命名 Vibe')+'</strong><div class="ql-vcard-badges">'+qlVibeEncodeBadge(p)+'<span class="ql-vibe-state">'+esc(qlVibeSourceLabel(p))+(p.sourceName?' · '+esc(String(p.sourceName).slice(0,24)):'')+'</span><span class="ql-vibe-state">'+esc(qlVibeStateLabel(p))+'</span></div>'+extra+'</div>'+(actions?'<div class="ql-vcard-actions">'+actions+'</div>':'')+'</div>';
}
function qlRenderVibeArea(){
 const s=cfg();
 const poolHost=$('#ql-vibe-pool-list'),groupHost=$('#ql-vibe-groups-list');
 if(poolHost){
  {const cn=$('#ql-vibe-pool-count');if(cn)cn.textContent='（'+(s.vibePool||[]).length+' 条）';const dg=qlVibeDupGroups(s),n=dg.reduce((a,x)=>a+x.length-1,0),tip=$('#ql-vibe-pool-dup-tip'),btn=$('#ql-vibe-pool-dedupe');if(tip)tip.textContent=n?'发现 '+n+' 条重复的 Vibe（编码相同），点“合并重复”只保留一份，分组里的引用会自动指向保留的那条。':'没有重复的 Vibe。';if(btn)btn.disabled=!n;if(cn&&n)cn.textContent+=' · 有 '+n+' 条重复';}
  const q=String($('#ql-vibe-pool-filter')?.value||'').trim().toLowerCase();
  const items=(s.vibePool||[]).filter(p=>!q||String(p.name||'').toLowerCase().includes(q));
  for(const id of [...selectedVibePoolIds])if(!(s.vibePool||[]).some(p=>p.id===id))selectedVibePoolIds.delete(id);
  const toggleBtn=$('#ql-vibe-pool-batch-toggle');if(toggleBtn)toggleBtn.textContent=vibePoolBatchMode?'退出多选':'多选建组';
  const bar=$('#ql-vibe-pool-batch-bar');if(bar)bar.hidden=!vibePoolBatchMode;
  if(vibePoolBatchMode){
   const cnt=$('#ql-vibe-pool-batch-count');if(cnt)cnt.textContent='已选 '+selectedVibePoolIds.size+' 条';
   const tgt=$('#ql-vibe-pool-batch-target');
   if(tgt){const old=tgt.value;tgt.innerHTML='<option value="">加入已有分组…</option>'+s.vibes.map(g=>'<option value="'+esc(g.id)+'">'+esc(g.name||'未命名分组')+'</option>').join('');if([...tgt.options].some(o=>o.value===old))tgt.value=old;}
  }
  poolHost.innerHTML=items.map(p=>{
   const used=s.vibes.filter(g=>(g.refs||[]).some(r=>r.poolId===p.id)).length;
   const stateSel='<select data-vp-state="'+esc(p.id)+'" aria-label="原图状态"><option value="keep"'+((p.imageState||'keep')==='keep'?' selected':'')+'>保留原图</option><option value="hide"'+(p.imageState==='hide'?' selected':'')+'>隐藏原图</option><option value="replace">替换原图…</option><option value="delete"'+(p.imageState==='delete'?' selected':'')+'>删除原图</option></select>';
   const body='<label>名称（同步到所有引用它的分组）</label><input data-vp-name="'+esc(p.id)+'" value="'+esc(p.name||'')+'"><label>原图</label>'+stateSel+'<p class="ql-muted">被 '+used+' 个分组引用。原图状态只影响显示与导出，不影响编码数据。</p>';
   const pick=vibePoolBatchMode?'<label class="ql-vp-pick"><input type="checkbox" data-vp-pick="'+esc(p.id)+'"'+(selectedVibePoolIds.has(p.id)?' checked':'')+'></label>':'';
   return qlVibeCardHtml(p,{extra:body,pick,actions:'<button type="button" class="menu_button" data-vp-export="'+esc(p.id)+'">导出</button><button type="button" class="menu_button" data-vp-delete="'+esc(p.id)+'">删除</button>'});
  }).join('')||'<p class="ql-muted">'+(q?'没有匹配的 Vibe。':'Vibe 池还是空的。可以在“新建与导入”导入文件，或在“Vibe 生成”用图片直接编码。')+'</p>';
 }
 if(groupHost){
  const gq=String($('#ql-vibe-group-filter')?.value||'').trim().toLowerCase();
  const poolName=id=>String((s.vibePool||[]).find(x=>x.id===id)?.name||'').toLowerCase();
  const shownGroups=s.vibes.map((g,i)=>({g,i})).filter(({g})=>!gq||String(g.name||'').toLowerCase().includes(gq)||(g.refs||[]).some(r=>poolName(r.poolId).includes(gq)));
  groupHost.innerHTML=shownGroups.map(({g,i})=>{
   const active=Number(s.activeVibeIndex)===i;
   const mats=(g.refs||[]).map((r,j)=>({r,j,p:(s.vibePool||[]).find(x=>x.id===r.poolId)}));
   const usable=mats.filter(m=>m.p&&qlVibeEntryHasEncoding(m.p)).length;
   const rows=mats.map(({r,j,p})=>p?('<div class="ql-vref">'+qlVibeThumbHtml(p)+'<div class="ql-vcard-main"><strong class="ql-vcard-name">'+esc(p.name||'未命名')+'</strong><div class="ql-vcard-badges">'+qlVibeEncodeBadge(p)+'</div><div class="ql-row"><div><label>参考强度</label><input type="number" min="0" max="1" step="0.05" data-vg-strength="'+esc(g.id)+'|'+j+'" value="'+Math.max(0,Math.min(1,Number(r.strength??0.6)))+'"></div><div><label>Information Extracted</label><input type="number" disabled title="编码时已固定；要改需重新用原图编码" value="'+Math.max(0,Math.min(1,Number(r.informationExtracted??p.informationExtracted??1)))+'"></div></div></div><div class="ql-vcard-actions"><button type="button" class="menu_button" data-vg-unref="'+esc(g.id)+'|'+j+'">移出分组</button></div></div>'):('<div class="ql-vref"><div class="ql-vthumb is-empty">缺失</div><div class="ql-vcard-main"><strong>引用的 Vibe 已不在池中</strong></div><div class="ql-vcard-actions"><button type="button" class="menu_button" data-vg-unref="'+esc(g.id)+'|'+j+'">移出分组</button></div></div>')).join('');
   const addable=(s.vibePool||[]).filter(p=>!(g.refs||[]).some(r=>r.poolId===p.id));
   const addSel='<div class="ql-row"><select data-vg-addsel="'+esc(g.id)+'"><option value="">从 Vibe 池添加…</option>'+addable.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name||'未命名')+'</option>').join('')+'</select><button type="button" class="menu_button" data-vg-add="'+esc(g.id)+'">添加</button></div>';
   return '<div class="ql-record ql-vibe-group'+(active?' is-active':'')+'"><div class="ql-vibe-group-top"><div class="ql-vibe-group-info"><strong>'+esc(g.name||'未命名分组')+'</strong><p>'+usable+' / '+mats.length+' 条参考可用'+(active?' · 当前使用中':'')+'</p></div><button type="button" class="menu_button" data-vg-use="'+esc(g.id)+'">'+(active?'当前使用中':'整组使用')+'</button></div><label>分组名称</label><input data-vg-name="'+esc(g.id)+'" value="'+esc(g.name||'')+'"><details class="ql-vibe-details"'+(mats.length<=3?' open':'')+'><summary>组内参考（'+mats.length+'）</summary>'+(rows||'<p class="ql-muted">这个分组还没有引用任何 Vibe。</p>')+addSel+'</details><div class="ql-vibe-group-actions"><button type="button" class="menu_button" data-vg-export="'+esc(g.id)+'">导出本组</button><button type="button" class="menu_button" data-vg-delete="'+esc(g.id)+'">删除分组（不删池内 Vibe）</button></div></div>';
  }).join('')||'<p class="ql-muted">'+(gq?'没有匹配的分组。':'暂无分组。分组只引用 Vibe 池里的条目，删除分组不会删掉池里的 Vibe。')+'</p>';
 }
 const sel=$('#ql-vibe-import-target');
 if(sel){
  const old=sel.value;
  sel.innerHTML='<option value="__new__">新建分组并引用（保留文件里的分组结构）</option><option value="__pool__">仅放入 Vibe 池</option>'+s.vibes.map(g=>'<option value="'+esc(g.id)+'">追加到分组：'+esc(g.name||'未命名分组')+'</option>').join('');
  if([...sel.options].some(o=>o.value===old))sel.value=old;
 }
 const gSel=$('#ql-vibe-encode-target');
 if(gSel){
  const old=gSel.value;
  gSel.innerHTML='<option value="__pool__">仅放入 Vibe 池</option><option value="__new__">同时新建同名分组</option>'+s.vibes.map(g=>'<option value="'+esc(g.id)+'">同时加入分组：'+esc(g.name||'未命名分组')+'</option>').join('');
  if([...gSel.options].some(o=>o.value===old))gSel.value=old;
 }
 try{renderActiveVibes();}catch{}
 // 预设页「组合编辑器」的 Vibe 下拉(#ql-combo-vibe)只在 renderBindings() 里重建；之前这里只刷新了
 // 独立配置的下拉(renderActiveVibes)，Vibe 池页新建/批量建组/编码新建分组这几条路径存完组没顺带刷它，
 // 导致新分组要等切一次库页才会出现在组合编辑器里。这里统一补上，和「加工栏·组装调试」存为分组时
 // 的刷新范围保持一致。
 try{if(typeof renderBindings==='function')renderBindings();}catch{}
}
// ---- 导入 ----
function qlVibeEntriesFromItem(item,naiModel){
 const rawSource=item.raw||item;
 const encoded=extractUsableVibe(rawSource,naiModel);
 const entries=Array.isArray(item.entries)?item.entries.map(x=>{
  const source=x.raw?{...x.raw,image:x.image||x.raw.image||''}:x;
  const extracted=extractUsableVibe(source,naiModel);
  const image=typeof x.image==='string'&&x.image.trim()?x.image.trim().replace(/^data:(?:application\/octet-stream|image\/[^;]+);base64,/i,'').replace(/\s+/g,''):extracted?.image||'';
  return {...x,image,raw:x.raw||undefined,strength:Number(x.strength??extracted?.strength??0.6),informationExtracted:Number(x.informationExtracted??extracted?.informationExtracted??1)};
 }):(encoded||(rawSource.identifier==='novelai-vibe-transfer'&&rawSource.encodings&&Object.keys(rawSource.encodings).length))?[...(encoded?[encoded]:[{image:typeof rawSource.image==='string'?rawSource.image:'',strength:Number(rawSource.importInfo?.strength??0.6),informationExtracted:1}]).map(entry=>({...entry,raw:(rawSource.identifier==='novelai-vibe-transfer'?(({image,thumbnail,...rest})=>rest)(rawSource):rawSource),image:typeof rawSource.image==='string'?rawSource.image:entry.image,thumbnail:typeof rawSource.thumbnail==='string'?rawSource.thumbnail:undefined,strength:Number(rawSource.importInfo?.strength??entry.strength??0.6),informationExtracted:Number(entry.informationExtracted??1)}))]:[];
 return entries.filter(x=>x&&typeof x.image==='string'&&((x.image.length>160&&/^[A-Za-z0-9+/]+={0,2}$/.test(x.image))||(x.raw&&x.raw.encodings&&qlVibeEntryHasEncoding(x))));
}
async function qlVibeImportFile(file,mode){
 const s=cfg(),naiModel=s.naiModel||'nai-diffusion-4-5-full';
 let data;
 try{data=JSON.parse(await file.text());}catch{
  const files=await readVibeArchiveJson(file);
  if(!files.length)throw new Error('无法从该文件中读取 JSON 资源；该 Vibe 文件可能使用了当前浏览器不支持的打包格式。');
  data=files;
 }
 const candidates=collectVibeItems(data,file.name);
 let pooledNew=0,pooledReused=0,groupsMade=0,refsAdded=0;
 const targetGroup=mode&&mode!=='__new__'&&mode!=='__pool__'?s.vibes.find(g=>g.id===mode):null;
 for(const item of candidates){
  const entries=qlVibeEntriesFromItem(item,naiModel);
  if(!entries.length)continue;
  const refs=[];
  for(const [j,entry] of entries.entries()){
   const withName={...entry,name:entry.name||entry.title||entry.label||entry.filename||entry.raw?.name||entry.raw?.title||entry.raw?.label||(entries.length===1&&item.name?item.name:(item.name||'参考')+' '+(j+1))};
   const r=qlVibeAddToPool(s,withName,'import',file.name);
   if(r.created)pooledNew++;else pooledReused++;
   refs.push({poolId:r.item.id,strength:Number(withName.strength??0.6),informationExtracted:Number(withName.informationExtracted??1)});
  }
  if(mode==='__pool__')continue;
  if(targetGroup){for(const ref of refs)if(!targetGroup.refs.some(x=>x.poolId===ref.poolId)){targetGroup.refs.push(ref);refsAdded++;}}
  else{
   const g={id:qlUid(),name:String(item.name||file.name||'导入的 Vibe 组'),refs,source:'import',sourceName:file.name,importedAt:Date.now(),vibeVersion:2,_vibeMigrationVersion:1};
   s.vibes.push(g);groupsMade++;
  }
 }
 if(!pooledNew&&!pooledReused)throw new Error('没有识别到可用的 Vibe 编码。请确认文件内包含当前模型对应的 NovelAI Vibe 编码，或是带有 entries 的 Vibe 分组；普通图片请到「Vibe 生成」页用图片直接编码。');
 qlVibeAttach(s);save();
 return {pooledNew,pooledReused,groupsMade,refsAdded};
}
// ---- 导出 ----
function qlVibeExportGroupOf(items,name,hideImages){
 return {name,entries:items.map(({p,r})=>{
  const m={...p,strength:Number(r?.strength??p.strength??0.6),informationExtracted:Number(r?.informationExtracted??p.informationExtracted??1)};
  const st=p.imageState||'keep';
  delete m.thumb;delete m.imageState;
  if(!hideImages&&(st==='keep'||st==='replace')&&p.thumb)m.thumbnail=p.thumb;
  return m;
 })};
}
function qlVibeDownload(groups,fileName,hide){
 const payload=exportVibeGroups(!!hide,groups);
 downloadJson(payload,String(fileName||'vibe').replace(/[\\/:*?"<>|]+/g,'_').trim()||'vibe');
}
// ---- 事件 ----
function qlBindVibeArea(){
 const root=$('#shizhen-panel');if(!root||root.dataset.qlVibeBound)return;root.dataset.qlVibeBound='1';
 const st=t=>{const el=$('#ql-vibe-status');if(el)el.textContent=t;};
 // 子页面切换
 root.addEventListener('click',e=>{
  const tab=e.target.closest('.ql-vsubtab');if(!tab)return;
  const scope=tab.closest('[data-subpage-panel="vibes"]');if(!scope)return;
  scope.querySelectorAll('.ql-vsubtab').forEach(b=>{const on=b===tab;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));});
  scope.querySelectorAll('[data-vsub-panel]').forEach(p=>{const on=p.dataset.vsubPanel===tab.dataset.vsub;p.hidden=!on;});
 });
 $('#ql-vibe-create-group').onclick=async()=>{
  const name=await qlPrompt('给新 Vibe 分组起个名字：','我的 Vibe 组');if(name===null)return;
  const clean=name.trim();if(!clean){st('分组名称不能为空。');return;}
  const s=cfg();s.vibes.push({id:qlUid(),name:clean,refs:[],source:'manual',createdAt:Date.now(),vibeVersion:2,_vibeMigrationVersion:1});
  qlVibeAttach(s);save();qlRenderVibeArea();st('已创建分组「'+clean+'」，到「Vibe 编辑」里从池中添加参考。');
 };
 $('#ql-vibe-pool-batch-toggle').onclick=()=>{vibePoolBatchMode=!vibePoolBatchMode;if(!vibePoolBatchMode)selectedVibePoolIds.clear();qlRenderVibeArea();};
 $('#ql-vibe-pool-batch-create').onclick=()=>{
  if(!selectedVibePoolIds.size){st('先勾选要放进新分组的 Vibe。');return;}
  const s=cfg(),name=$('#ql-vibe-pool-batch-name').value.trim()||('新分组 '+(s.vibes.length+1));
  const refs=(s.vibePool||[]).filter(p=>selectedVibePoolIds.has(p.id)).map(p=>({poolId:p.id,strength:Number(p.strength??0.6),informationExtracted:Number(p.informationExtracted??1)}));
  s.vibes.push({id:qlUid(),name,refs,source:'manual',createdAt:Date.now(),vibeVersion:2,_vibeMigrationVersion:1});
  qlVibeAttach(s);save();vibePoolBatchMode=false;selectedVibePoolIds.clear();$('#ql-vibe-pool-batch-name').value='';qlRenderVibeArea();
  st('已用选中的 '+refs.length+' 条 Vibe 新建分组「'+name+'」。');
 };
 $('#ql-vibe-pool-batch-addto').onclick=()=>{
  if(!selectedVibePoolIds.size){st('先勾选要加入分组的 Vibe。');return;}
  const gid=$('#ql-vibe-pool-batch-target').value;if(!gid){st('选一个要加入的分组。');return;}
  const s=cfg(),g=s.vibes.find(x=>x.id===gid);if(!g){st('分组不存在了，刷新一下再试。');return;}
  let added=0;
  for(const p of (s.vibePool||[]).filter(p=>selectedVibePoolIds.has(p.id))){
   if(g.refs.some(r=>r.poolId===p.id))continue;
   g.refs.push({poolId:p.id,strength:Number(p.strength??0.6),informationExtracted:Number(p.informationExtracted??1)});added++;
  }
  save();vibePoolBatchMode=false;selectedVibePoolIds.clear();qlRenderVibeArea();
  st('已把 '+added+' 条 Vibe 加入分组「'+(g.name||'未命名分组')+'」。');
 };
 $('#ql-vibe-pick').onclick=()=>$('#ql-vibe-import-file').click();
 $('#ql-vibe-import-file').onchange=async e=>{
  const file=e.target.files?.[0];if(!file)return;
  try{
   const r=await qlVibeImportFile(file,$('#ql-vibe-import-target').value);
   qlRenderVibeArea();
   st('导入完成：新增 '+r.pooledNew+' 条到 Vibe 池'+(r.pooledReused?'，'+r.pooledReused+' 条已存在（复用）':'')+(r.groupsMade?'，新建 '+r.groupsMade+' 个分组':'')+(r.refsAdded?'，追加 '+r.refsAdded+' 条引用':'')+'。');
  }catch(err){st('导入失败：'+(err?.message||String(err)));}
  finally{e.target.value='';}
 };
 // 图片编码
 let encodeFile=null;
 const encStatus=t=>{const el=$('#ql-vibe-encode-status');if(el)el.textContent=t;};
 $('#ql-vibe-encode-pick').onclick=()=>$('#ql-vibe-encode-file').click();
 $('#ql-vibe-encode-file').onchange=async e=>{
  const f=e.target.files?.[0];if(!f)return;encodeFile=f;
  try{const url=await qlMakeThumbFromDataUrl(await qlReadFileDataUrl(f));$('#ql-vibe-encode-preview').innerHTML='<div class="ql-vthumb big"><img src="'+esc(url)+'" alt=""></div>';}catch(err){encStatus('读取图片失败：'+(err?.message||err));}
  if(!$('#ql-vibe-encode-name').value)$('#ql-vibe-encode-name').value=f.name.replace(/\.[^.]+$/,'');
  encStatus('已选择：'+f.name);
 };
 $('#ql-vibe-encode-model').innerHTML=QL_VIBE_ENCODE_MODELS.map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join('');
 $('#ql-vibe-encode-model').value=QL_VIBE_ENCODE_MODELS.some(m=>m[0]===cfg().naiModel)?cfg().naiModel:'nai-diffusion-4-5-full';
 const infoInput=$('#ql-vibe-encode-info'),infoOut=$('#ql-vibe-encode-info-out');
 infoInput.oninput=()=>{infoOut.textContent=Number(infoInput.value).toFixed(2);};infoInput.oninput();
 $('#ql-vibe-encode-run').onclick=async()=>{
  if(!encodeFile){encStatus('请先选择一张图片。');return;}
  const btn=$('#ql-vibe-encode-run');btn.disabled=true;encStatus('正在向 NovelAI 请求编码…（会消耗 Anlas，按官网规则计费）');
  try{
   const s=cfg();
   const entry=await qlEncodeFileToVibe(encodeFile,{name:$('#ql-vibe-encode-name').value.trim(),model:$('#ql-vibe-encode-model').value,informationExtracted:infoInput.value,strength:$('#ql-vibe-encode-strength').value});
   const r=qlVibeAddToPool(s,entry,'encode',entry.sourceName);
   if(!r.created){encStatus('池里已经有完全相同的编码，已复用。');}
   const mode=$('#ql-vibe-encode-target').value;
   let target=null;
   if(mode==='__new__'){target={id:qlUid(),name:entry.name,refs:[],source:'encode',createdAt:Date.now(),vibeVersion:2,_vibeMigrationVersion:1};s.vibes.push(target);}
   else if(mode!=='__pool__')target=s.vibes.find(g=>g.id===mode);
   if(target&&!target.refs.some(x=>x.poolId===r.item.id))target.refs.push({poolId:r.item.id,strength:entry.strength,informationExtracted:entry.informationExtracted});
   qlVibeAttach(s);save();qlRenderVibeArea();
   encStatus('编码完成：「'+r.item.name+'」已加入 Vibe 池'+(target?'，并加入分组「'+target.name+'」':'')+'。');
  }catch(err){encStatus('编码失败：'+(err?.message||String(err)));}
  finally{btn.disabled=false;}
 };
 // 池 / 分组（事件委托）
 const poolReplace=async(id)=>{
  const input=document.createElement('input');input.type='file';input.accept='image/*';
  input.onchange=async()=>{const f=input.files?.[0];if(!f)return;const s=cfg(),p=s.vibePool.find(x=>x.id===id);if(!p)return;try{const shrunk=await qlMakeThumbFromDataUrl(await qlReadFileDataUrl(f));p.thumb=await persistImageToTavern(shrunk,'vibe-'+String(p.id||Date.now()));p.imageState='replace';save();qlRenderVibeArea();}catch(err){st('替换原图失败：'+(err?.message||err));}};
  input.click();
 };
 root.addEventListener('change',async e=>{
  const t=e.target,s=cfg();
  if(t.dataset?.vpName!==undefined){const p=s.vibePool.find(x=>x.id===t.dataset.vpName);if(p){p.name=t.value.trim()||p.name||'未命名 Vibe';save();qlRenderVibeArea();}}
  else if(t.dataset?.vpState!==undefined){
   const p=s.vibePool.find(x=>x.id===t.dataset.vpState);if(!p)return;
   if(t.value==='replace'){await poolReplace(p.id);qlRenderVibeArea();return;}
   if(t.value==='delete'){if(!await qlConfirm('删除原图后无法恢复显示（编码数据不受影响，之后可以用“替换原图”换一张）。继续吗？')){qlRenderVibeArea();return;}p.thumb='';p.imageState='delete';}
   else if(t.value==='hide'){p.imageState='hide';}
   else {if(!p.thumb){qlRenderVibeArea();st('这条 Vibe 已没有原图，请选择“替换原图…”。');return;}p.imageState='keep';}
   save();qlRenderVibeArea();
  }
  else if(t.dataset?.vgName!==undefined){const g=s.vibes.find(x=>x.id===t.dataset.vgName);if(g){g.name=t.value.trim()||g.name||'未命名分组';save();qlRenderVibeArea();}}
  else if(t.dataset?.vgStrength!==undefined){const [gid,j]=t.dataset.vgStrength.split('|'),g=s.vibes.find(x=>x.id===gid),ref=g?.refs?.[Number(j)];if(ref){ref.strength=Math.max(0,Math.min(1,Number(t.value)||0));save();st('已保存参考强度。');}}
  else if(t.dataset?.vpPick!==undefined){if(t.checked)selectedVibePoolIds.add(t.dataset.vpPick);else selectedVibePoolIds.delete(t.dataset.vpPick);const cnt=$('#ql-vibe-pool-batch-count');if(cnt)cnt.textContent='已选 '+selectedVibePoolIds.size+' 条';}
  else if(t.id==='ql-vibe-pool-filter'||t.id==='ql-vibe-group-filter'){qlRenderVibeArea();}
 });
 root.addEventListener('input',e=>{if(e.target.id==='ql-vibe-pool-filter'||e.target.id==='ql-vibe-group-filter')qlRenderVibeArea();});
 root.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;
  const d=b.dataset,s=cfg();
  if(b.id==='ql-vibe-pool-dedupe'){const n=qlVibeDupGroups(s).reduce((a,x)=>a+x.length-1,0);if(!n)return;if(!await qlConfirm('合并 '+n+' 条重复的 Vibe？只保留每组里最靠前的一条，分组引用会改指向它。'))return;const r=qlVibeMergeDups(s);save();qlRenderVibeArea();st('已合并，移除了 '+r+' 条重复。');return;}
  if(d.vpDelete!==undefined){
   const p=s.vibePool.find(x=>x.id===d.vpDelete);if(!p)return;
   const users=s.vibes.filter(g=>(g.refs||[]).some(r=>r.poolId===p.id));
   if(!await qlConfirm('从 Vibe 池删除「'+(p.name||'未命名')+'」？'+(users.length?'它会同时从 '+users.length+' 个分组中移除。':'')+'此操作无法撤销。'))return;
   s.vibePool=s.vibePool.filter(x=>x.id!==p.id);for(const g of s.vibes)g.refs=(g.refs||[]).filter(r=>r.poolId!==p.id);
   save();qlRenderVibeArea();st('已从 Vibe 池删除。');
  }else if(d.vpExport!==undefined){
   const p=s.vibePool.find(x=>x.id===d.vpExport);if(!p)return;
   qlVibeDownload([qlVibeExportGroupOf([{p,r:null}],p.name||'vibe',false)],p.name||'vibe');st('已导出「'+(p.name||'Vibe')+'」。');
  }else if(d.vgUse!==undefined){
   const i=s.vibes.findIndex(g=>g.id===d.vgUse),g=s.vibes[i];if(!g)return;
   if(!g.entries.some(qlVibeEntryHasEncoding)){st('这个分组里没有可用的预编码 Vibe。');return;}
   s.activeVibeIndex=i;s.activeVibeId=g.id;save();qlRenderVibeArea();st('已整组启用：'+(g.name||'未命名分组'));
  }else if(d.vgDelete!==undefined){
   const g=s.vibes.find(x=>x.id===d.vgDelete);if(!g)return;
   if(!await qlConfirm('删除分组「'+(g.name||'未命名')+'」？池里的 Vibe 不会被删除。'))return;
   s.vibes=s.vibes.filter(x=>x!==g);
   if(s.activeVibeId===g.id){s.activeVibeId='';s.activeVibeIndex=-1;}
   save();qlRenderVibeArea();renderBindings();st('已删除分组（池里的 Vibe 保留）。');
  }else if(d.vgUnref!==undefined){
   const [gid,j]=d.vgUnref.split('|'),g=s.vibes.find(x=>x.id===gid);if(!g)return;
   g.refs.splice(Number(j),1);save();qlRenderVibeArea();st('已移出分组（池里的 Vibe 保留）。');
  }else if(d.vgAdd!==undefined){
   const g=s.vibes.find(x=>x.id===d.vgAdd),sel=b.parentElement.querySelector('[data-vg-addsel]');if(!g||!sel?.value){st('请先选择要添加的 Vibe。');return;}
   const p=s.vibePool.find(x=>x.id===sel.value);if(!p)return;
   g.refs.push({poolId:p.id,strength:p.strength??0.6,informationExtracted:p.informationExtracted??1});save();qlRenderVibeArea();
  }else if(d.vgExport!==undefined){
   const g=s.vibes.find(x=>x.id===d.vgExport);if(!g)return;
   const items=(g.refs||[]).map(r=>({p:s.vibePool.find(x=>x.id===r.poolId),r})).filter(x=>x.p);
   qlVibeDownload([qlVibeExportGroupOf(items,g.name||'vibe',false)],g.name||'vibe');st('已导出分组「'+(g.name||'')+'」，仅含当前组。');
  }
 });
}

// ===== 拾帧工坊：NovelAI 图生图 / 局部重绘 / 重点修复（基础版）=====
// 来源：影像缓存 / 本地上传。结果进影像缓存，并记录来源（sourceAt）与修改参数，方便继续修改。
const qlWs={img:null,w:0,h:0,sourceRecord:null,tool:'brush',undo:[],redo:[],drawing:false,rectStart:null,rectBase:null,busy:false,maskScale:4};
function qlWsFitSize(w,h){
 const maxArea=1024*1024;let k=Math.min(1,Math.sqrt(maxArea/(w*h)));
 let tw=Math.max(64,Math.round(w*k/64)*64),th=Math.max(64,Math.round(h*k/64)*64);
 while(tw*th>maxArea*1.02){if(tw>=th)tw-=64;else th-=64;}
 return {w:Math.max(64,tw),h:Math.max(64,th)};
}
function qlWsMaskCtx(){return $('#ql-ws-mask')?.getContext('2d');}
function qlWsSnapshot(){const c=$('#ql-ws-mask');if(!c)return;const ctx=qlWsMaskCtx();qlWs.undo.push(ctx.getImageData(0,0,c.width,c.height));if(qlWs.undo.length>30)qlWs.undo.shift();qlWs.redo=[];qlWsSyncButtons();}
function qlWsMaskIsEmpty(){const c=$('#ql-ws-mask');if(!c)return true;const d=qlWsMaskCtx().getImageData(0,0,c.width,c.height).data;for(let i=3;i<d.length;i+=4)if(d[i]>10)return false;return true;}
function qlWsSyncButtons(){
 const u=$('#ql-ws-undo'),r=$('#ql-ws-redo');if(u)u.disabled=!qlWs.undo.length;if(r)r.disabled=!qlWs.redo.length;
 const mode=$('#ql-ws-mode')?.value;const hint=$('#ql-ws-mode-hint');
 if(hint)hint.textContent=mode==='inpaint'?(qlWsMaskIsEmpty()?'局部重绘：请先用画笔或矩形涂出要重绘的区域（涂色处会被重画）。':'局部重绘：只重画涂色区域，其余保持原样。'):'图生图：整张图按强度重新生成。';
}
async function qlWsSetSource(src,record){
 const img=await qlLoadImageSrc(src);
 const fit=qlWsFitSize(img.naturalWidth,img.naturalHeight);
 qlWs.img=img;qlWs.w=fit.w;qlWs.h=fit.h;qlWs.sourceRecord=record||null;qlWs.undo=[];qlWs.redo=[];
 const base=$('#ql-ws-base'),mask=$('#ql-ws-mask');
 base.width=fit.w;base.height=fit.h;base.getContext('2d').drawImage(img,0,0,fit.w,fit.h);
 mask.width=Math.round(fit.w/qlWs.maskScale);mask.height=Math.round(fit.h/qlWs.maskScale);
 mask.style.aspectRatio=fit.w+'/'+fit.h;base.style.aspectRatio=fit.w+'/'+fit.h;
 $('#ql-ws-stage').hidden=false;$('#ql-ws-size').textContent='工作尺寸 '+fit.w+' × '+fit.h+'（已按 64 的倍数与面积上限适配）';
 if(record){$('#ql-ws-prompt').value=record.basePrompt||record.prompt||'';$('#ql-ws-negative').value=record.negative||cfg().negative||'';}
 else if(!$('#ql-ws-negative').value)$('#ql-ws-negative').value=cfg().negative||'';
 qlWsSyncButtons();
}
function qlWsPoint(e){const c=$('#ql-ws-mask'),r=c.getBoundingClientRect();return {x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height};}
function qlWsStroke(from,to,erase){
 const ctx=qlWsMaskCtx(),size=Number($('#ql-ws-brush').value)||24;
 ctx.save();ctx.globalCompositeOperation=erase?'destination-out':'source-over';ctx.strokeStyle='#ff3b6b';ctx.fillStyle='#ff3b6b';
 ctx.lineWidth=Math.max(1,size/qlWs.maskScale);ctx.lineCap='round';ctx.lineJoin='round';
 ctx.beginPath();ctx.moveTo(from.x,from.y);ctx.lineTo(to.x+0.01,to.y+0.01);ctx.stroke();ctx.restore();
}
function qlWsBindCanvas(){
 const c=$('#ql-ws-mask');if(!c||c.dataset.bound)return;c.dataset.bound='1';
 let last=null;
 c.addEventListener('pointerdown',e=>{
  if(!qlWs.img)return;e.preventDefault();c.setPointerCapture(e.pointerId);qlWs.drawing=true;qlWsSnapshot();
  const p=qlWsPoint(e);last=p;
  if(qlWs.tool==='rect'){qlWs.rectStart=p;qlWs.rectBase=qlWsMaskCtx().getImageData(0,0,c.width,c.height);}
  else qlWsStroke(p,p,qlWs.tool==='eraser');
 });
 c.addEventListener('pointermove',e=>{
  if(!qlWs.drawing)return;e.preventDefault();const p=qlWsPoint(e);
  if(qlWs.tool==='rect'){const ctx=qlWsMaskCtx();ctx.putImageData(qlWs.rectBase,0,0);ctx.fillStyle='#ff3b6b';ctx.fillRect(Math.min(qlWs.rectStart.x,p.x),Math.min(qlWs.rectStart.y,p.y),Math.abs(p.x-qlWs.rectStart.x),Math.abs(p.y-qlWs.rectStart.y));}
  else{qlWsStroke(last,p,qlWs.tool==='eraser');last=p;}
 });
 const end=()=>{if(!qlWs.drawing)return;qlWs.drawing=false;qlWs.rectBase=null;qlWsSyncButtons();};
 c.addEventListener('pointerup',end);c.addEventListener('pointercancel',end);
}
function qlWsExportImage(){const c=document.createElement('canvas');c.width=qlWs.w;c.height=qlWs.h;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(qlWs.img,0,0,c.width,c.height);return c.toDataURL('image/png').replace(/^data:[^,]*,/,'');}
function qlWsExportMask(){
 const m=$('#ql-ws-mask'),c=document.createElement('canvas');c.width=qlWs.w;c.height=qlWs.h;const x=c.getContext('2d');
 x.fillStyle='#000';x.fillRect(0,0,c.width,c.height);
 const t=document.createElement('canvas');t.width=m.width;t.height=m.height;const tx=t.getContext('2d');
 // 把涂色（半透明红）二值化为纯白
 const d=m.getContext('2d').getImageData(0,0,m.width,m.height);for(let i=0;i<d.data.length;i+=4){const on=d.data[i+3]>60;d.data[i]=d.data[i+1]=d.data[i+2]=on?255:0;d.data[i+3]=255;}
 tx.putImageData(d,0,0);x.imageSmoothingEnabled=false;x.drawImage(t,0,0,c.width,c.height);
 return c.toDataURL('image/png').replace(/^data:[^,]*,/,'');
}
function qlWsRenderSources(){
 const host=$('#ql-ws-sources');if(!host)return;
 const recs=(cfg().records||[]).filter(r=>r&&r.dataUrl&&(r.collection||'cache')!=='deleted').slice(0,36);
 host.innerHTML=recs.map(r=>'<button type="button" class="ql-ws-src" data-ws-src="'+r.at+'" title="'+esc(String(r.basePrompt||r.prompt||'').slice(0,80))+'"><img src="'+esc(r.dataUrl)+'" alt="" loading="lazy"></button>').join('')||'<p class="ql-muted">影像缓存里还没有图片，可以直接上传。</p>';
}
function qlWsFillAlbumOptions(keep){
 const sel=$('#ql-ws-album');if(!sel)return;
 const s=cfg(),albums=new Map();
 getCharacterCards().forEach((card,index)=>{albums.set(String(index),String(card?.name||card?.avatar||('角色 '+(index+1))).trim()||('角色 '+(index+1)));});
 for(const r of s.records||[]){if(r?.albumCharacterName){const k=String(r.albumCharacterKey||r.albumCharacterName||'');if(k&&!albums.has(k))albums.set(k,String(r.albumCharacterName));}}
 for(const [k,n] of Object.entries(s.albumNames||{})){if(k&&!albums.has(String(k)))albums.set(String(k),String(n||k));}
 const prev=keep??sel.value??s.wsAlbumTarget??'';
 sel.innerHTML='<option value="">影像缓存（默认）</option><option value="src">与来源图同一相册（来源不在相册则存缓存）</option>'+[...albums.entries()].map(([k,n])=>'<option value="k:'+esc(k)+'">相册：'+esc(n)+'</option>').join('');
 const want=prev||s.wsAlbumTarget||'';
 sel.value=[...sel.options].some(o=>o.value===want)?want:'';
}
async function qlWsOpenFromRecord(r,{fromAlbum=false}={}){
 if(!r)return;
 try{const modal=$('#ql-image-cache-modal');if(modal){modal.hidden=true;modal.style.display='';}}catch{}
 const root=$('#shizhen-panel');
 root?.querySelector('button.ql-tab[data-page="generate"]')?.click();
 root?.querySelector('.ql-subtab[data-subpage="workshop"]')?.click();
 try{await qlWsSetSource(r.dataUrl,r);qlWsRenderSources();if(fromAlbum&&r.albumCharacterName){qlWsFillAlbumOptions('src');}}catch(err){status('载入工坊失败：'+(err?.message||err));}
}
async function qlWsRun(){
 if(qlWs.busy)return;
 const st=t=>{$('#ql-ws-status').textContent=t;};
 if(!qlWs.img){st('请先选择一张来源图片。');return;}
 const mode=$('#ql-ws-mode').value,prompt=$('#ql-ws-prompt').value.trim();
 if(!prompt){st('请填写提示词。');return;}
 if(mode==='inpaint'&&qlWsMaskIsEmpty()){st('局部重绘需要先涂出重绘区域。');return;}
 const c=cfg();
 if(c.provider!=='novelai'&&c.provider!=='novelai-thirdparty'){st('拾帧工坊需要使用 NovelAI（官网或第三方）后端。');return;}
 qlWs.busy=true;$('#ql-ws-run').disabled=true;st('正在请求 NovelAI……');
 try{
  const params={mode,image:qlWsExportImage(),mask:mode==='inpaint'?qlWsExportMask():'',width:qlWs.w,height:qlWs.h,strength:Number($('#ql-ws-strength').value),noise:Number($('#ql-ws-noise').value),seed:$('#ql-ws-seed').value.trim()===''?null:Number($('#ql-ws-seed').value)};
  const useVibe=$('#ql-ws-vibe').checked&&Number(c.activeVibeIndex??-1)>=0?c.vibes[Number(c.activeVibeIndex)]:null;
  const url=await requestImage(prompt,$('#ql-ws-negative').value.trim(),useVibe,null,params);
  const stored=await persistImageToTavern(url,'workshop-'+Date.now());
  const src=qlWs.sourceRecord;
  const rec={at:Date.now(),source:'workshop',collection:'cache',prompt,basePrompt:prompt,negative:$('#ql-ws-negative').value.trim(),provider:c.provider,model:c.naiModel,size:qlWs.w+'x'+qlWs.h,dataUrl:stored,preset:null,vibe:useVibe?{name:useVibe.name||'',entries:(useVibe.entries||[]).map(e=>({name:e.name||'',strength:e.strength??0.6}))}:null,workshop:{mode,strength:params.strength,noise:params.noise,seed:params.seed,sourceAt:src?.at||null,sourceKind:src?'cache':'upload',masked:mode==='inpaint'}};
  let albumNote='';
  {const v=$('#ql-ws-album')?.value||'';c.wsAlbumTarget=v;
   if(v==='src'&&src?.albumCharacterName){rec.albumCharacterName=src.albumCharacterName;rec.albumCharacterKey=src.albumCharacterKey??src.albumCharacterName;rec.collection='character-album';albumNote=src.albumCharacterName;}
   else if(v.startsWith('k:')){const k=v.slice(2),opt=[...$('#ql-ws-album').options].find(o=>o.value===v);const n=String((opt?.textContent||'').replace(/^相册：/,'')||k);rec.albumCharacterName=n;rec.albumCharacterKey=k;rec.collection='character-album';albumNote=n;}}
  c.records.unshift(rec);save();history();qlWsRenderSources();try{renderAlbums();renderLibrary();}catch{}
  $('#ql-ws-result').innerHTML='<img src="'+esc(stored)+'" alt="工坊结果"><div class="ql-row"><button type="button" class="menu_button" id="ql-ws-continue">以此图继续修改</button></div>';
  $('#ql-ws-continue').onclick=async()=>{try{await qlWsSetSource(stored,rec);$('#ql-ws-stage').scrollIntoView({behavior:'smooth',block:'start'});}catch(e){st('载入失败：'+(e?.message||e));}};
  st(albumNote?'完成，结果已存入「'+albumNote+'」相册（保留了来源关系与参数）。':'完成，结果已存入影像缓存（保留了来源关系与参数）。');
 }catch(e){console.error('[拾帧 工坊] 失败',e);st('失败：'+(e?.message||String(e)));}
 finally{qlWs.busy=false;$('#ql-ws-run').disabled=false;}
}
function qlBindWorkshop(){
 const root=$('#shizhen-panel');if(!root||root.dataset.qlWsBound||!$('#ql-ws-mask'))return;root.dataset.qlWsBound='1';
 qlWsBindCanvas();qlWsRenderSources();qlWsFillAlbumOptions(cfg().wsAlbumTarget||'');{const a=$('#ql-ws-album');if(a)a.onchange=()=>{cfg().wsAlbumTarget=a.value;save();};}
 $('#ql-ws-sources').addEventListener('click',async e=>{const b=e.target.closest('[data-ws-src]');if(!b)return;const r=cfg().records.find(x=>String(x.at)===b.dataset.wsSrc);if(!r)return;
  $('#ql-ws-sources').querySelectorAll('.ql-ws-src').forEach(x=>x.classList.toggle('is-selected',x===b));
  try{await qlWsSetSource(r.dataUrl,r);}catch(err){$('#ql-ws-status').textContent='载入失败：'+(err?.message||err);}});
 $('#ql-ws-upload-btn').onclick=()=>$('#ql-ws-upload').click();
 $('#ql-ws-upload').onchange=async e=>{const f=e.target.files?.[0];if(!f)return;try{await qlWsSetSource(await qlReadFileDataUrl(f),null);}catch(err){$('#ql-ws-status').textContent='载入失败：'+(err?.message||err);}finally{e.target.value='';}};
 root.querySelectorAll('[data-ws-tool]').forEach(b=>b.onclick=()=>{qlWs.tool=b.dataset.wsTool;root.querySelectorAll('[data-ws-tool]').forEach(x=>x.classList.toggle('is-selected',x===b));});
 $('#ql-ws-undo').onclick=()=>{const c=$('#ql-ws-mask'),ctx=qlWsMaskCtx();if(!qlWs.undo.length)return;qlWs.redo.push(ctx.getImageData(0,0,c.width,c.height));ctx.putImageData(qlWs.undo.pop(),0,0);qlWsSyncButtons();};
 $('#ql-ws-redo').onclick=()=>{const c=$('#ql-ws-mask'),ctx=qlWsMaskCtx();if(!qlWs.redo.length)return;qlWs.undo.push(ctx.getImageData(0,0,c.width,c.height));ctx.putImageData(qlWs.redo.pop(),0,0);qlWsSyncButtons();};
 $('#ql-ws-clear').onclick=()=>{const c=$('#ql-ws-mask');if(!qlWs.img)return;qlWsSnapshot();qlWsMaskCtx().clearRect(0,0,c.width,c.height);qlWsSyncButtons();};
 $('#ql-ws-mode').onchange=qlWsSyncButtons;
 for(const [id,out] of [['ql-ws-strength','ql-ws-strength-out'],['ql-ws-noise','ql-ws-noise-out'],['ql-ws-brush','ql-ws-brush-out']]){const el=$('#'+id);el.oninput=()=>{$('#'+out).textContent=el.value;};el.oninput();}
 $('#ql-ws-run').onclick=qlWsRun;
}

function vibeModelKey(model){
 if(model.includes('nai-diffusion-5-curated'))return 'v5curated';
 if(model.includes('nai-diffusion-5-full'))return 'v5full';
 if(model.includes('4-5-curated'))return 'v4-5curated';
 if(model.includes('4-5-full'))return 'v4-5full';
 if(model.includes('4-curated'))return 'v4curated';
 if(model.includes('4-full'))return 'v4full';
 if(model.includes('diffusion-3'))return 'v3';
 return 'v4-5full';
}
function extractUsableVibe(raw,model='nai-diffusion-4-5-full'){
 const seen=new WeakSet();let found='',foundGroup=null;
 const clean=value=>String(value||'').trim().replace(/^data:(?:application\/octet-stream|image\/[^;]+);base64,/i,'').replace(/\s+/g,'').replace(/-/g,'+').replace(/_/g,'/');
 const key=vibeModelKey(model),normalizeKey=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const isPayload=value=>{const v=clean(value);return v.length>160&&/^[A-Za-z0-9+/]+={0,2}$/.test(v);};
 const walk=(value,keyName='',canonical=false)=>{
  if(found||value==null)return;
  if(typeof value==='string'){
   const v=clean(value);
   if((canonical||/^(?:encoding|encoded|encodedVibe|encoded_vibe|vibeEncoding|vibe_encoding|vibeData|vibe_data|payload|base64|imageBase64|image_base64|referenceImage|reference_image)$/i.test(keyName))&&isPayload(v)){found=v;return;}
   return;
  }
  if(typeof value!=='object'||seen.has(value))return;
  seen.add(value);
  if(Array.isArray(value)){for(const item of value)walk(item,keyName,canonical);return;}
  const isCanonical=value.identifier==='novelai-vibe-transfer';
  if(isCanonical&&key==='v3'&&typeof value.image==='string'&&isPayload(value.image)){found=clean(value.image);return;}
  if(value.encodings&&typeof value.encodings==='object'){
   const encodings=value.encodings;
   const matchingKey=Object.keys(encodings).find(k=>normalizeKey(k)===normalizeKey(key)||normalizeKey(k).replace(/^v/,'')===normalizeKey(key).replace(/^v/,''));
   let group=matchingKey?encodings[matchingKey]:null;
   const unwrap=entry=>{
    if(typeof entry==='string')return isPayload(entry)?{payload:clean(entry),group:entry}:null;
    if(!entry||typeof entry!=='object')return null;
    const direct=entry.encoding??entry.encoded??entry.data??entry.payload??entry.base64;
    if(typeof direct==='string'&&isPayload(direct))return {payload:clean(direct),group:entry};
    for(const child of Object.values(entry)){const result=child&&typeof child==='object'?unwrap(child):null;if(result)return result;}
    return null;
   };
   let result=group?unwrap(group):null;
   if(!result){
    // Some .naiv4vibe exports spell model keys differently or nest the encoding under another level.
    for(const candidate of Object.values(encodings)){result=unwrap(candidate);if(result)break;}
   }
   if(result){found=result.payload;foundGroup=result.group;return;}
   // Do not stop here: some bundle variants keep a usable payload beside the encodings map.
  }
  if(isCanonical&&typeof value.image==='string'&&isPayload(value.image)){found=clean(value.image);return;}
  for(const [k,v] of Object.entries(value)){if(k==='encodings'||(isCanonical&&k==='image'))continue;walk(v,k,false);}
 };
 walk(raw);
 if(!found)return null;
 const serialized=safeMigrationStringify(raw)||'';
 const readNumber=(re,fallback)=>{const m=serialized.match(re);return m?Number(m[1]):fallback;};
 const strength=Number.isFinite(Number(raw?.importInfo?.strength))?Number(raw.importInfo.strength):readNumber(/"(?:reference_strength|referenceStrength|strength)"\s*:\s*([0-9.]+)/i,0.6);
 let informationExtracted=readNumber(/"(?:reference_information_extracted|referenceInformationExtracted|information_extracted|informationExtracted|info_extracted|infoExtracted)"\s*:\s*([0-9.]+)/i,1);
 const group=foundGroup&&typeof foundGroup==='object'?foundGroup:raw?.encodings?.[key];
 if(group&&typeof group==='object'){
  const enc=('encoding' in group||'encoded' in group||'data' in group||'payload' in group)?group:Object.values(group).find(v=>v&&typeof v==='object'&&('encoding' in v||'encoded' in v||'data' in v||'payload' in v));
  const info=enc?.params?.information_extracted??enc?.params?.informationExtracted??enc?.infoExtracted;
  if(Number.isFinite(Number(info)))informationExtracted=Number(info);
 }
 return {image:found,strength,informationExtracted};
}
function renderActivePresets(){const select=$('#ql-active-preset');if(!select)return;const s=cfg(),prior=String(s.activeComboIndex??-1);select.innerHTML='<option value="-1">不使用组合</option>'+s.combinations.map((p,i)=>'<option value="'+i+'">'+esc(p.name||('组合 '+(i+1)))+'</option>').join('');select.value=s.combinations[Number(prior)]?prior:'-1';renderViewfinderVibeStrength();}
function renderActiveArtists(){const select=$('#ql-active-artist');if(!select)return;const s=cfg(),prior=String(s.activePresetIndex??-1);select.innerHTML='<option value="-1">不使用画师串</option>'+s.presets.map((p,i)=>'<option value="'+i+'">'+esc(p.name||('画师串 '+(i+1)))+'</option>').join('');select.value=s.presets[Number(prior)]?prior:'-1';}
function renderActiveConfigMode(){const s=cfg(),mode=$('#ql-active-config-mode');if(!mode)return;mode.value=s.activeConfigMode==='separate'?'separate':'combo';$('#ql-combo-config-row').hidden=mode.value!=='combo';$('#ql-separate-config-row').hidden=mode.value!=='separate';$('#ql-apply-preset').textContent=mode.value==='combo'?'应用组合':'应用独立选择';}
function getCharacterCards(){const ctx=getContext()||{};if(Array.isArray(ctx.characters)&&ctx.characters.length)return ctx.characters;if(Array.isArray(window.characters)&&window.characters.length)return window.characters;if(Array.isArray(ctx.characters))return ctx.characters;if(Array.isArray(window.characters))return window.characters;return [];}
function currentCharacter(){const ctx=getContext()||{},id=ctx.characterId,ch=id!=null&&Number.isInteger(Number(id))&&Number(id)>=0?getCharacterCards()[Number(id)]:null;return {id:id==null?'':String(id),name:ch?.name||ch?.avatar||ctx.name2||''};}
function renderBindings(){const s=cfg(),select=$('#ql-bind-character'),preset=$('#ql-bind-preset'),vibe=$('#ql-bind-vibe'),list=$('#ql-bindings-list'),global=$('#ql-global-combo'),globalDisplay=$('#ql-global-combo-display');if(!select||!preset||!vibe)return;const scope=$('#ql-preset-scope'),globalPanel=$('#ql-global-default-card'),characterPanel=$('#ql-binding-default-card');if(scope&&globalPanel&&characterPanel){const paintScope=()=>{const current=scope.value==='character';globalPanel.hidden=current;characterPanel.hidden=!current;};if(!scope.dataset.bound){scope.addEventListener('change',paintScope);scope.dataset.bound='1';}paintScope();}const comboOptions='<option value="-1">不使用预设</option>'+s.combinations.map((x,i)=>'<option value="'+i+'">'+esc(x.name||('组合 '+(i+1)))+'</option>').join('');if(global){const oldGlobal=String(s.globalComboIndex??-1);global.innerHTML=comboOptions;global.value=s.combinations[Number(oldGlobal)]?oldGlobal:'-1';}if(globalDisplay){const oldGlobal=String(s.globalComboIndex??-1);globalDisplay.innerHTML=comboOptions;globalDisplay.value=s.combinations[Number(oldGlobal)]?oldGlobal:'-1';}
 {const sizes=[['832x1216','竖版 · 832 × 1216'],['768x1344','长竖版 · 768 × 1344'],['1024x1024','正方形 · 1024 × 1024'],['1216x832','横版 · 1216 × 832'],['1344x768','宽横版 · 1344 × 768']];
  const sizeOpts=blank=>'<option value="">'+blank+'</option>'+sizes.map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join('');
  const comboOpts=blank=>'<option value="-1">'+blank+'</option>'+s.combinations.map((x,i)=>'<option value="'+i+'">'+esc(x.name||('组合 '+(i+1)))+'</option>').join('');
  {const en=$('#ql-extra-neg');if(en&&document.activeElement!==en)en.value=String(s.extraNegative||'');const to=$('#ql-timeout');if(to){to.value=String(s.requestTimeoutSec??180);if(to.value!==String(s.requestTimeoutSec??180))to.value='180';}}
  const setSel=(el,html,val)=>{if(!el)return;el.innerHTML=html;el.value=String(val??'');if(el.value!==String(val??''))el.value=el.options[0]?.value||'';};
  setSel($('#ql-body-size'),sizeOpts('跟随取景区当前尺寸'),s.bodySize||'');
  for(const [id,key,sizeKey] of [['sb','sbComboIndex','sbSize'],['egg','eggComboIndex','eggSize'],['phone','phoneComboIndex','phoneSize']]){
   setSel($('#ql-'+id+'-combo'),comboOpts('跟随正文'),s.combinations[Number(s[key])]?s[key]:-1);
   setSel($('#ql-'+id+'-size'),sizeOpts('跟随正文'),s[sizeKey]||'');}
 }
 const chars=getCharacterCards(),current=currentCharacter();const options=chars.map((ch,i)=>({id:String(i),name:ch?.name||ch?.avatar||('角色 '+(i+1))}));if(current.id&&!options.some(x=>x.id===current.id))options.unshift({id:current.id,name:current.name||('当前角色 '+current.id)});const oldValue=select.value;select.innerHTML='<option value="">选择角色卡</option>'+options.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join('');if(options.some(x=>x.id===oldValue))select.value=oldValue;else if(options.some(x=>x.id===current.id))select.value=current.id;preset.innerHTML='<option value="-1">不绑定组合</option>'+s.combinations.map((x,i)=>'<option value="'+i+'">'+esc(x.name||('组合 '+(i+1)))+'</option>').join('');vibe.innerHTML='<option value="-1">组合内 Vibe 自动绑定</option>';const selected=options.find(o=>o.id===select.value);const binding=findCharacterBinding(select.value,selected?.name,s);
 {const sizes=[['832x1216','竖版 · 832 × 1216'],['768x1344','长竖版 · 768 × 1344'],['1024x1024','正方形 · 1024 × 1024'],['1216x832','横版 · 1216 × 832'],['1344x768','宽横版 · 1344 × 768']];
  const sizeOpts='<option value="">跟随通用预设</option>'+sizes.map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join('');
  const comboOpts='<option value="-1">跟随通用预设</option>'+s.combinations.map((x,i)=>'<option value="'+i+'">'+esc(x.name||('组合 '+(i+1)))+'</option>').join('');
  const put=(id,html,val)=>{const el=$('#'+id);if(!el)return;el.innerHTML=html;el.value=String(val??'');if(el.value!==String(val??''))el.value=el.options[0].value;};
  const cv=v=>s.combinations[Number(v)]?String(v):'-1';
  put('ql-bind-preset',comboOpts,cv(binding?.combinationIndex));put('ql-bind-body-size',sizeOpts,binding?.bodySize||'');
  put('ql-bind-sb-combo',comboOpts,cv(binding?.sbComboIndex));put('ql-bind-sb-size',sizeOpts,binding?.sbSize||'');
  put('ql-bind-egg-combo',comboOpts,cv(binding?.eggComboIndex));put('ql-bind-egg-size',sizeOpts,binding?.eggSize||'');
  put('ql-bind-phone-combo',comboOpts,cv(binding?.phoneComboIndex));put('ql-bind-phone-size',sizeOpts,binding?.phoneSize||'');}if(list)list.innerHTML=s.bindings.map((b,i)=>'<div class="ql-record"><strong>'+esc(b.characterName||('角色 '+b.characterKey))+'</strong><p>'+[['正文',b.combinationIndex,b.bodySize],['状态栏',b.sbComboIndex,b.sbSize],['彩蛋',b.eggComboIndex,b.eggSize],['小手机',b.phoneComboIndex,b.phoneSize]].map(([l,ci,sz])=>{const nm=s.combinations[Number(ci)]?.name;return (nm||sz)?l+'：'+esc(nm||'跟随')+(sz?' · '+esc(sz):''):'';}).filter(Boolean).join('　')+'</p><button class="menu_button" data-binding-delete="'+i+'">删除绑定</button></div>').join('')||'<p class="ql-muted">暂无角色默认组合</p>';list?.querySelectorAll('[data-binding-delete]').forEach(btn=>btn.onclick=()=>{s.bindings.splice(+btn.dataset.bindingDelete,1);save();renderBindings();});}
function applyCurrentBinding(){const current=currentCharacter();if(!current.id)return;const s=cfg(),binding=findCharacterBinding(current.id,current.name,s);if(!binding)return;const i=Number(binding.combinationIndex??-1),c=s.combinations[i];if(!c)return;s.activeConfigMode='combo';s.activeComboIndex=i;s.activePresetIndex=Number(c.artistIndex??-1);s.activeVibeIndex=Number(c.vibeIndex??-1);renderActivePresets();renderActiveVibes();renderActiveConfigMode();status('已应用角色默认组合：'+(current.name||current.id));}function renderActiveVibes(){
 const select=$('#ql-active-vibe');if(!select)return;
 const prior=String(cfg().activeVibeIndex??-1);
 select.innerHTML='<option value="-1">不使用 Vibe</option>'+cfg().vibes.map((v,i)=>'<option value="'+i+'">'+esc(v.name||('Vibe '+(i+1)))+(v.hasPayload?' · 已识别编码':' · 尚无可用编码')+'</option>').join('');
 select.value=cfg().vibes[Number(prior)]?prior:'-1';
 renderViewfinderVibeStrength();
}
let lastPngCleanReport='';
async function preparePngDownloadBlob(blob,forceClean=false){
 lastPngCleanReport='';
 if(!blob&&!forceClean)return blob;
 const bytes=new Uint8Array(await blob.arrayBuffer());
 const signature=[137,80,78,71,13,10,26,10];
 if(bytes.length<8||!signature.every((v,i)=>bytes[i]===v)){
  lastPngCleanReport='未执行清洗：下载内容不是标准 PNG，已保留原文件，避免错误转换。';
  return blob;
 }
 // APNG 有动画帧；canvas 只能可靠导出当前帧，因此动画 PNG 继续采用无损数据块清理。
 let hasAnimation=false,offset=8;
 while(offset+12<=bytes.length){
  const length=((bytes[offset]<<24)|(bytes[offset+1]<<16)|(bytes[offset+2]<<8)|bytes[offset+3])>>>0;
  const end=offset+12+length;
  if(end>bytes.length)throw new Error('PNG 数据块长度异常，已停止清洗以避免损坏图片。');
  const type=String.fromCharCode(bytes[offset+4],bytes[offset+5],bytes[offset+6],bytes[offset+7]);
  if(type==='acTL'){hasAnimation=true;break;}
  offset=end;
  if(type==='IEND')break;
 }
 if(!hasAnimation){
  // 清洗选项必须先把原图解码到同尺寸 Canvas，再导出全新的 PNG；不缩放、不裁切、不转 JPG。
  let bitmap=null, imageUrl=null;
  try{
   const canvas=document.createElement('canvas');
   let width=0,height=0,drawSource=null;
   if(typeof createImageBitmap==='function'){
    bitmap=await createImageBitmap(blob);
    width=bitmap.width;height=bitmap.height;drawSource=bitmap;
   }else{
    imageUrl=URL.createObjectURL(blob);
    const image=new Image();
    image.decoding='async';
    image.src=imageUrl;
    await new Promise((resolve,reject)=>{
     image.onload=resolve;
     image.onerror=()=>reject(new Error('浏览器无法解码 PNG，未执行重绘清洗'));
    });
    width=image.naturalWidth;height=image.naturalHeight;drawSource=image;
   }
   if(!width||!height)throw new Error('PNG 图片尺寸无效，未执行重绘清洗');
   canvas.width=width;canvas.height=height;
   const context=canvas.getContext('2d',{alpha:true,willReadFrequently:false});
   if(!context)throw new Error('无法创建 Canvas 画布，未执行重绘清洗');
   context.clearRect(0,0,width,height);
   context.drawImage(drawSource,0,0,width,height);
   const canvasBlob=await new Promise((resolve,reject)=>{
    canvas.toBlob(result=>result?resolve(result):reject(new Error('浏览器重新编码 PNG 失败，未执行重绘清洗')),'image/png');
   });
   if(!canvasBlob||canvasBlob.type!=='image/png')throw new Error('浏览器未能导出 PNG，未执行重绘清洗');

   // Canvas 重绘后再检查 PNG 数据块，明确移除文本、EXIF、时间及未知附加块。
   // 这样不只依赖浏览器是否会在 toBlob() 时自动丢弃元数据。
   const outputBytes=new Uint8Array(await canvasBlob.arrayBuffer());
   const outputSignature=[137,80,78,71,13,10,26,10];
   if(outputBytes.length<8||!outputSignature.every((v,i)=>outputBytes[i]===v))throw new Error('Canvas 导出的文件不是有效 PNG');
   const keepAfterRedraw=new Set(['IHDR','PLTE','IDAT','IEND','tRNS','sRGB','gAMA','cHRM','iCCP','sBIT','bKGD','hIST','pHYs']);
   const outputChunks=[outputBytes.slice(0,8)];
   const removedAfterRedraw=[];
   let outputOffset=8,hasIend=false;
   while(outputOffset+12<=outputBytes.length){
    const chunkLength=((outputBytes[outputOffset]<<24)|(outputBytes[outputOffset+1]<<16)|(outputBytes[outputOffset+2]<<8)|outputBytes[outputOffset+3])>>>0;
    const chunkEnd=outputOffset+12+chunkLength;
    if(chunkEnd>outputBytes.length)throw new Error('Canvas 输出 PNG 数据块长度异常');
    const chunkType=String.fromCharCode(outputBytes[outputOffset+4],outputBytes[outputOffset+5],outputBytes[outputOffset+6],outputBytes[outputOffset+7]);
    const isCritical=chunkType.charCodeAt(0)>=65&&chunkType.charCodeAt(0)<=90;
    if(isCritical||keepAfterRedraw.has(chunkType))outputChunks.push(outputBytes.slice(outputOffset,chunkEnd));
    else removedAfterRedraw.push(chunkType);
    outputOffset=chunkEnd;
    if(chunkType==='IEND'){hasIend=true;break;}
   }
   if(!hasIend)throw new Error('Canvas 输出 PNG 缺少 IEND 结束块');
   const resultBlob=new Blob(outputChunks,{type:'image/png'});
   if(!resultBlob.size)throw new Error('PNG 元数据二次清理失败');
   const uniqueRemoved=[...new Set(removedAfterRedraw)];
   lastPngCleanReport='已执行 Canvas 重绘并二次清理 PNG 数据块（原尺寸 '+width+'×'+height+'）。'+(removedAfterRedraw.length?'额外移除 '+removedAfterRedraw.length+' 个附加块：'+uniqueRemoved.join('、')+'。':'已检查重绘后的 PNG，未发现额外文本/EXIF/时间或未知附加块。');
   return resultBlob;
  }catch(error){
   console.error('[拾帧 Lite] Canvas PNG 重绘失败',error);
   throw new Error('PNG 重绘清洗失败，未下载原始文件：'+(error?.message||String(error)));
  }finally{
   bitmap?.close?.();
   if(imageUrl)URL.revokeObjectURL(imageUrl);
  }
 }
 // 动画 PNG 或浏览器不支持 Canvas 解码时，保留图像数据块并移除常见文本/附加元数据块。
 const keep=new Set(['IHDR','PLTE','IDAT','IEND','tRNS','sRGB','gAMA','cHRM','iCCP','sBIT','bKGD','hIST','pHYs','acTL','fcTL','fdAT']);
 const chunks=[bytes.slice(0,8)],removed=[];
 offset=8;let ended=false;
 while(offset+12<=bytes.length){
  const length=((bytes[offset]<<24)|(bytes[offset+1]<<16)|(bytes[offset+2]<<8)|bytes[offset+3])>>>0;
  const chunkEnd=offset+12+length;
  if(chunkEnd>bytes.length)throw new Error('PNG 数据块长度异常，已停止清洗以避免损坏图片。');
  const type=String.fromCharCode(bytes[offset+4],bytes[offset+5],bytes[offset+6],bytes[offset+7]);
  const critical=type.charCodeAt(0)>=65&&type.charCodeAt(0)<=90;
  if(critical||keep.has(type))chunks.push(bytes.slice(offset,chunkEnd));
  else removed.push(type);
  offset=chunkEnd;
  if(type==='IEND'){ended=true;break;}
 }
 if(!ended)throw new Error('PNG 缺少 IEND 结束块，无法安全清洗元数据。');
 const trailingBytes=bytes.length-offset;
 const cleaned=new Blob(chunks,{type:'image/png'});
 if(!cleaned.size)throw new Error('PNG 元数据清洗失败。');
 const unique=[...new Set(removed)];
 lastPngCleanReport=removed.length||trailingBytes
  ? '清洗完成：移除 '+removed.length+' 个附加数据块'+(unique.length?'（'+unique.join('、')+'）':'')+(trailingBytes?'，并移除 IEND 后的 '+trailingBytes+' 字节附加数据':'')+'。'
  : '检查完成：未发现可移除的数据块；此文件可能含动画或其他非标准嵌入数据。';
 return cleaned;
}
async function convertImageBlobToJpeg(blob){
 if(!blob)throw new Error('无法读取图片文件，已阻止未转换的原图下载。');
 let bitmap=null,tempUrl=null;
 try{
  let width=0,height=0,source=null;
  if(typeof createImageBitmap==='function'){bitmap=await createImageBitmap(blob);width=bitmap.width;height=bitmap.height;source=bitmap;}
  else{tempUrl=URL.createObjectURL(blob);const im=new Image();im.decoding='async';im.src=tempUrl;await new Promise((resolve,reject)=>{im.onload=resolve;im.onerror=()=>reject(new Error('浏览器无法解码图片，JPG 转换失败'));});width=im.naturalWidth;height=im.naturalHeight;source=im;}
  if(!width||!height)throw new Error('图片尺寸无效，无法转换 JPG');
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('无法创建 JPG 转换画布');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);ctx.drawImage(source,0,0,width,height);
  const result=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('JPG 编码失败')),'image/jpeg',0.94));
  if(!result||result.type!=='image/jpeg')throw new Error('浏览器未能生成 JPG 文件');
  return result;
 }finally{bitmap?.close?.();if(tempUrl)URL.revokeObjectURL(tempUrl);}
}
async function saveCleanImage(src,filename,forceClean=false){
 if(!src)throw new Error('这条缓存记录没有可保存的图片数据。');
 let name=filename||'shizhen-image.png';
 const wantedExt=cfg().downloadFormat==='jpg'?'jpg':'png';name=String(name).replace(/\.(?:png|jpe?g|webp|gif|avif)$/i,'')+'.'+wantedExt;
 let objectUrl=src, fileBlob=null;
 try{
  if(/^data:image\//i.test(src)){
   const comma=src.indexOf(',');
   if(comma<0)throw new Error('图片数据格式无效');
   const header=src.slice(0,comma),raw=src.slice(comma+1);
   let blob;
   if(/;base64/i.test(header)){
    const binary=atob(raw.replace(/\s/g,''));
    const chunks=[];
    for(let i=0;i<binary.length;i+=0x8000){
     const part=binary.slice(i,i+0x8000),bytes=new Uint8Array(part.length);
     for(let j=0;j<part.length;j++)bytes[j]=part.charCodeAt(j);
     chunks.push(bytes);
    }
    blob=new Blob(chunks,{type:(header.match(/^data:([^;]+)/i)||[])[1]||'image/png'});
   }else{
    blob=new Blob([decodeURIComponent(raw)],{type:(header.match(/^data:([^;]+)/i)||[])[1]||'image/png'});
   }
   fileBlob=blob;objectUrl=URL.createObjectURL(blob);
  }else{
   // 清洗模式禁止在源文件读取失败时退回原图，否则用户会误以为下载的是已清洗文件。
   try{
    const response=await fetch(src);
    if(!response.ok)throw new Error('读取缓存图片失败（HTTP '+response.status+'）');
    fileBlob=await response.blob();
    objectUrl=URL.createObjectURL(fileBlob);
   }catch(error){
    console.warn('[拾帧 Lite] 无法读取缓存图片源',error);
    if(forceClean)throw new Error('无法读取缓存原图，因此没有下载任何文件。请重新打开缓存详情后再试。');
   }
  }
  const downloadFormat=cfg().downloadFormat==='jpg'?'jpg':'png';
  if(downloadFormat==='jpg'){
   if(!fileBlob)throw new Error('无法读取图片文件，已阻止未转换的原图下载。');
   let bitmap=null,tempUrl=null;
   try{
    let width=0,height=0,source=null;
    if(typeof createImageBitmap==='function'){bitmap=await createImageBitmap(fileBlob);width=bitmap.width;height=bitmap.height;source=bitmap;}
    else{tempUrl=URL.createObjectURL(fileBlob);const im=new Image();im.decoding='async';im.src=tempUrl;await new Promise((resolve,reject)=>{im.onload=resolve;im.onerror=()=>reject(new Error('浏览器无法解码图片，JPG 转换失败'));});width=im.naturalWidth;height=im.naturalHeight;source=im;}
    if(!width||!height)throw new Error('图片尺寸无效，无法转换 JPG');
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('无法创建 JPG 转换画布');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);ctx.drawImage(source,0,0,width,height);
    fileBlob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('JPG 编码失败')),'image/jpeg',0.94));
    if(!fileBlob||fileBlob.type!=='image/jpeg')throw new Error('浏览器未能生成 JPG 文件');
    name=name.replace(/\.(png|jpe?g|webp|gif|avif)$/i,'')+'.jpg';
    const previousUrl=objectUrl;objectUrl=URL.createObjectURL(fileBlob);if(previousUrl&&previousUrl!==src)URL.revokeObjectURL(previousUrl);
    lastPngCleanReport='JPG 已重新编码为 image/jpeg；原 PNG 元数据未复制到新文件。';
   }finally{bitmap?.close?.();if(tempUrl)URL.revokeObjectURL(tempUrl);}
  }else{
   if(!fileBlob)throw new Error('未能读取图片文件，因此已阻止原图下载。');
   const mime=(fileBlob.type||'').toLowerCase();
   const looksPng=mime==='image/png'||/\.png$/i.test(name);
   if(!looksPng)throw new Error('当前缓存不是可确认的 PNG（文件类型：'+(fileBlob.type||'未知')+'），为避免把未清洗原图误当成清洗版，已取消下载。');
   const previousUrl=objectUrl;
   fileBlob=await preparePngDownloadBlob(fileBlob,forceClean);
   if(!fileBlob||!fileBlob.size)throw new Error('PNG 清洗结果为空，已取消下载。');
   objectUrl=URL.createObjectURL(fileBlob);
   if(previousUrl&&previousUrl!==src)URL.revokeObjectURL(previousUrl);
  }
  const a=document.createElement('a');
  a.href=objectUrl;a.download=name;a.rel='noopener';
  // 从拾帧本体读取当前 CSS 主题变量；auto 模式沿用酒馆主题。
  const themeRoot=document.querySelector('#shizhen-panel');
  const themeStyle=themeRoot?getComputedStyle(themeRoot):getComputedStyle(document.documentElement);
  const readTheme=(name,fallback)=>themeStyle.getPropertyValue(name).trim()||fallback;
  const theme={
   accent:readTheme('--ql-accent','#9aa9a5'),
   panel:readTheme('--ql-panel',getComputedStyle(document.body).backgroundColor||'#f5f5f5'),
   card:readTheme('--ql-card','#ffffff'),
   text:readTheme('--ql-text',getComputedStyle(document.body).color||'#333333'),
   muted:readTheme('--ql-muted','#777777'),
   border:readTheme('--ql-border','rgba(120,130,130,.25)')
  };
  const isDark=(()=>{const bg=theme.panel.toLowerCase();return bg.includes('39, 49, 61')||bg.includes('rgb(39, 49, 61')||bg==='#27313d'||bg.includes('rgba(39, 49, 61');})();
  // Always use a body-level sheet. Avoid nesting under Tavern dialogs/panels, whose transforms
  // and stacking contexts can displace fixed-position children on mobile.
  document.querySelector('[data-ql-download-sheet]')?.remove();
  // 使用原生 dialog.showModal() 将下载面板放进浏览器 Top Layer。
  // 普通 fixed + 极大 z-index 仍可能被酒馆模态框的层叠上下文压住。
  const overlay=document.createElement('dialog');
  overlay.setAttribute('data-ql-download-sheet','');
  overlay.style.cssText='position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;border:0;background:rgba(20,12,18,.62);display:flex;align-items:flex-end;justify-content:center;padding:12px;box-sizing:border-box;margin:0;overflow:auto;overscroll-behavior:contain;color:inherit;';
  overlay.style.setProperty('background',isDark?'rgba(0,0,0,.72)':'rgba(20,12,18,.42)','important');
  overlay.style.setProperty('position','fixed','important');
  overlay.style.setProperty('inset','0','important');
  overlay.style.setProperty('width','100vw','important');
  overlay.style.setProperty('height','100dvh','important');
  overlay.style.setProperty('max-width','none','important');
  overlay.style.setProperty('max-height','none','important');
  overlay.style.setProperty('border','0','important');
  overlay.style.setProperty('z-index','2147483647','important');
  overlay.style.setProperty('transform','none','important');
  overlay.style.setProperty('visibility','visible','important');
  overlay.style.setProperty('opacity','1','important');
  overlay.style.setProperty('pointer-events','auto','important');
  const sheet=document.createElement('section');
  sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-label','下载图片');
  sheet.style.cssText='position:relative;flex:0 1 480px;width:100%;max-width:480px;max-height:calc(100dvh - 24px);overflow:auto;box-sizing:border-box;border-radius:22px;padding:18px;box-shadow:0 12px 42px #0005;font-family:system-ui,sans-serif;margin:0 auto;transform:none;';
  Object.assign(sheet.style,{background:theme.panel,color:theme.text,border:'1px solid '+theme.border});
  const top=document.createElement('div');
  top.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;';
  const title=document.createElement('strong');title.textContent='下载图片';title.style.cssText='font-size:20px;color:'+theme.text+';';
  const close=document.createElement('button');close.type='button';close.className='ql-universal-close ql-download-modal-close';close.setAttribute('aria-label','关闭下载预览');close.title='关闭';close.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  top.append(title,close);
  const preview=document.createElement('img');preview.src=objectUrl;preview.alt='待保存的图片预览';preview.style.cssText='display:block;width:100%;max-height:min(38dvh,320px);object-fit:contain;border-radius:12px;background:'+theme.card+';border:1px solid '+theme.border+';';
  const filenameNode=document.createElement('div');filenameNode.textContent=name;filenameNode.style.cssText='margin:12px 0 6px;overflow-wrap:anywhere;font-size:14px;font-weight:600;color:'+theme.text+';';
  const hint=document.createElement('p');hint.textContent=(cfg().downloadFormat==='jpg'?'当前设置为 JPG：保存时会重新编码图片。':forceClean?'详情保存已启用 PNG 元数据清洗。':'PNG 下载会自动清洗元数据。')+' 点击下方按钮保存到设备；如果浏览器要求确认，请按提示继续。';hint.style.cssText='margin:0 0 16px;color:'+theme.muted+';font-size:13px;line-height:1.5;';
  a.textContent='保存图片';a.setAttribute('aria-label','保存图片到设备');a.style.cssText='display:block;box-sizing:border-box;width:100%;padding:14px 16px;border-radius:13px;border:1px solid '+theme.border+';background:'+theme.accent+';color:'+(isDark?'#17212a':theme.text)+';text-align:center;text-decoration:none;font-weight:750;font-size:16px;';
  a.addEventListener('click',async event=>{
   if(!fileBlob||!navigator.share||!navigator.canShare)return;
   const file=new File([fileBlob],name,{type:fileBlob.type||'image/png'});
   if(!navigator.canShare({files:[file]}))return;
   event.preventDefault();
   try{await navigator.share({files:[file],title:name});}
   catch(error){if(error?.name!=='AbortError')hint.textContent='系统分享失败：'+(error?.message||String(error))+'。请长按预览图，或尝试其他浏览器下载。';}
  });
  const cleanup=()=>{try{if(overlay.open)overlay.close();}catch{}overlay.remove();if(objectUrl!==src)setTimeout(()=>URL.revokeObjectURL(objectUrl),60*1000);};
  close.onclick=cleanup;
  overlay.addEventListener('click',e=>{if(e.target===overlay)cleanup();});
  sheet.append(top,preview,filenameNode,hint,a);
  overlay.append(sheet);
  // dialog.showModal() 会进入浏览器 Top Layer，优先级高于酒馆所有普通弹窗与插件面板。
  document.body.append(overlay);
  if(typeof overlay.showModal==='function'){
   overlay.showModal();
  }else{
   // 旧内核兜底：仍使用全屏 fixed 面板。
   overlay.setAttribute('open','');
  }
  Object.assign(overlay.style,{position:'fixed',left:'0',top:'0',right:'0',bottom:'0',width:'100vw',height:'100dvh',maxWidth:'none',maxHeight:'none',zIndex:'2147483647'});
  status('已打开下载面板，请点击“保存图片”。');
  return {opened:true,downloadStarted:false,edgeFallback:true};
 }catch(error){
  if(objectUrl!==src)URL.revokeObjectURL(objectUrl);
  throw new Error('保存图片失败：'+(error?.message||String(error))+'。如果酒馆内置页面拦截了保存，请尝试打开图片详情后长按图片。');
 }
}
function qlResolveAlbumStyle(style){if(typeof style==='string'&&style.startsWith('custom:'))return qlCustomAlbumStyles().some(x=>'custom:'+x.id===style)?'custom':'classic';const all=['classic','film','soft','pixel','ccd','polaroid','scroll','cyber','win','news','purikura','receipt','comic','player','wuxia'];if(!style||style==='follow'){const u=document.documentElement.getAttribute('data-ql-style');return all.includes(u)?u:'classic';}return all.includes(style)?style:'classic';}
const QL_ALBUM_STYLE_CLASSES='ql-album-classic ql-album-film ql-album-soft ql-album-pixel ql-album-ccd ql-album-polaroid ql-album-scroll ql-album-cyber ql-album-win ql-album-news ql-album-purikura ql-album-receipt ql-album-comic ql-album-player ql-album-wuxia ql-album-custom'.split(' ');
function applyChatAlbumStyle(card,style){if(!card)return;card.classList.remove(...QL_ALBUM_STYLE_CLASSES);card.classList.add('ql-album-'+qlResolveAlbumStyle(style));}
function applyChatAlbumButtonStyle(button,style){if(!button)return;button.classList.remove(...QL_ALBUM_STYLE_CLASSES);button.classList.add('ql-album-'+qlResolveAlbumStyle(style));}
// 标题标签也是“相册风格家族”的一份子：换相册风格时要连同它一起换 class，样式才会跟着变，
// 不然就会一直停留在生成那一刻的旧风格上（哪怕卡片本身已经跟着换了）。
function applyChatAlbumTitleStyle(badge,style){if(!badge)return;badge.classList.remove(...QL_ALBUM_STYLE_CLASSES);badge.classList.add('ql-chat-image-title','ql-album-'+qlResolveAlbumStyle(style));}
function applyChatTheme(element){if(!element)return;const preset=cfg().themePreset==='custom'?'custom':(['sage','lavender','oat','ink'].includes(cfg().themePreset)?cfg().themePreset:'mist');const palette=resolveThemePalette(preset,cfg().themeColor);const qlKeys=['--ql-accent','--ql-panel','--ql-card','--ql-text','--ql-muted','--ql-border','--ql-field','--ql-button-bg','--ql-button-hover','--ql-button-active','--ql-button-border','--ql-button-text'];const themeKeys=['--SmartThemeBodyColor','--SmartThemeBorderColor','--SmartThemeBlurTintColor','--SmartThemeEmColor','--SmartThemeQuoteColor','--SmartThemeUnderlineColor'];for(const key of [...qlKeys,...themeKeys])element.style.removeProperty(key);if(palette){const buttonBg='color-mix(in srgb, '+palette.accent+' 15%, '+palette.card+')';const buttonHover='color-mix(in srgb, '+palette.accent+' 25%, '+palette.card+')';const buttonActive=buttonBg;element.style.setProperty('--ql-accent',palette.accent);element.style.setProperty('--ql-panel',palette.panel);element.style.setProperty('--ql-card',palette.card);element.style.setProperty('--ql-text',palette.text);element.style.setProperty('--ql-muted',palette.muted);element.style.setProperty('--ql-border',palette.border);element.style.setProperty('--ql-field',palette.field);element.style.setProperty('--ql-button-bg',buttonBg);element.style.setProperty('--ql-button-hover',buttonHover);element.style.setProperty('--ql-button-active',buttonActive);element.style.setProperty('--ql-button-border',palette.border);element.style.setProperty('--ql-button-text',palette.text);element.style.setProperty('--SmartThemeBodyColor',palette.text);element.style.setProperty('--SmartThemeBorderColor',palette.border);element.style.setProperty('--SmartThemeBlurTintColor',palette.card);element.style.setProperty('--SmartThemeEmColor',palette.accent);element.style.setProperty('--SmartThemeQuoteColor',palette.muted);element.style.setProperty('--SmartThemeUnderlineColor',palette.accent);}}
function applyChatAlbumStyleToAll(style){qlApplyCustomAlbumCss(style);document.querySelectorAll('.ql-chat-image').forEach(card=>{applyChatAlbumStyle(card,style);applyChatTheme(card);});document.querySelectorAll('#chat .ql-inline-image-trigger').forEach(button=>{applyChatAlbumButtonStyle(button,style);applyChatTheme(button);});document.querySelectorAll('#chat .ql-chat-image-title').forEach(badge=>{applyChatAlbumTitleStyle(badge,style);applyChatTheme(badge);});document.querySelectorAll('#chat .ql-egg-chat').forEach(wrap=>{applyChatAlbumStyle(wrap,style);applyChatTheme(wrap);});}
// 正文与小剧场共用同一份图片翻页按钮 DOM，交互由各自的图片组提供。
function qlCreateChatImageArrow(direction){
 const isPrev=direction==='prev';
 const button=document.createElement('button');
 button.type='button';button.className='menu_button ql-chat-image-arrow ql-chat-image-arrow-'+(isPrev?'prev':'next');
 button.setAttribute('aria-label',isPrev?'上一张':'下一张');button.title=isPrev?'上一张':'下一张';
 button.innerHTML=isPrev?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>';
 return button;
}
function addMessageImage(host,url,prompt,taskKey,recordMeta={},anchor=null) {
 if(!host)return;
 // 只复用“活的”卡片（_qlCandidates 是挂在元素对象上的状态）；被重新序列化过的旧卡片在 processLatestAssistantMessage 里会被替换。
 let card=[...host.querySelectorAll('.ql-chat-image')].find(el=>el.dataset.qlTask===taskKey&&el._qlCandidates);
 if(!card){
  card=document.createElement('figure');card.className='ql-chat-image';card.dataset.qlTask=taskKey;card.dataset.qlPrompt=String(prompt||'');card.dataset.qlStamp=messageStamp(recordMeta.messageIndex);card.dataset.qlMessageIndex=String(recordMeta.messageIndex??'');card.dataset.qlChatId=String(recordMeta.chatId||getContext()?.chatId||'');
  const img=document.createElement('img');img.loading='lazy';img.alt='拾帧生成图片';
  const controls=document.createElement('div');controls.className='ql-chat-image-controls';
  const edit=document.createElement('button');edit.type='button';edit.className='menu_button ql-chat-image-edit';edit.setAttribute('aria-label','修改 tag');edit.title='修改 tag';edit.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3.5h10l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20z"/><path d="M15 3.5V8h4M8 12h8M8 16h6"/><path d="m14.5 18.5 4.8-4.8 1.5 1.5-4.8 4.8-2 .5z"/></svg>';
   const prev=qlCreateChatImageArrow('prev');
   const next=qlCreateChatImageArrow('next');
  const reroll=document.createElement('button');reroll.type='button';reroll.className='menu_button ql-chat-image-reroll';reroll.setAttribute('aria-label','重 Roll');reroll.title='重 Roll';reroll.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14-5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14 5l2-2"/><path d="M20 20v-4h-4"/></svg>';
  const collapse=document.createElement('button');collapse.type='button';collapse.className='ql-chat-image-collapse';collapse.setAttribute('aria-label','折叠图片');collapse.title='折叠图片';collapse.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg><span>拾帧相册 · PHOTO ALBUM</span>';
  const remove=document.createElement('button');remove.type='button';remove.className='menu_button ql-chat-image-remove';remove.setAttribute('aria-label','删除当前图片');remove.title='仅从正文隐藏当前图片，缓存和相册中的原图保留';remove.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="m6 7 1 14h10l1-14"/><path d="M9 7V4h6v3"/></svg>';
  const favorite=document.createElement('button');favorite.type='button';favorite.className='menu_button ql-chat-image-favorite';favorite.setAttribute('aria-label','收藏到角色相册');favorite.title='收藏到当前角色的相册';favorite.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg>';
  remove.disabled=true;remove.title='当前只有一张图片，无法删除最后一张；请使用重 Roll 生成其他图片后再删除。';
  remove.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();const current=card._qlCandidates?.[card._qlIndex];if(!current||card._qlCandidates.length<=1)return;const records=cfg().records||[];let changed=false;for(const item of records){if(item?.taskKey!==taskKey||!sameImageSource(item.dataUrl,current.url))continue;if(card.dataset.qlMessageIndex!==''&&Number(item.messageIndex)!==Number(card.dataset.qlMessageIndex))continue;if(card.dataset.qlChatId&&item.chatId&&item.chatId!==card.dataset.qlChatId)continue;item.hiddenInChat=true;changed=true;}if(changed)save();card._qlCandidates=card._qlCandidates.filter(candidate=>!sameImageSource(candidate.url,current.url));if(!card._qlCandidates.length){return;}card._qlIndex=Math.min(card._qlIndex,card._qlCandidates.length-1);card._qlRender?.();});

  const editor=document.createElement('div');editor.className='ql-chat-image-editor';editor.hidden=true;
  const tempConfig=document.createElement('div');tempConfig.className='ql-chat-image-temp-config';
  const tempPresetLabel=document.createElement('label');tempPresetLabel.textContent='重 Roll 配置';const tempPreset=document.createElement('select');tempPreset.className='ql-chat-image-temp-preset';tempPresetLabel.append(tempPreset);
  const tempSizeLabel=document.createElement('label');tempSizeLabel.textContent='本次尺寸';const tempSize=document.createElement('select');tempSize.className='ql-chat-image-temp-size';tempSizeLabel.append(tempSize);tempConfig.append(tempPresetLabel,tempSizeLabel);
  const textarea=document.createElement('textarea');textarea.className='ql-chat-image-tag-input';textarea.rows=3;textarea.value=String(prompt||'');textarea.setAttribute('aria-label','画面提示词');
  const saveTag=document.createElement('button');saveTag.type='button';saveTag.className='menu_button ql-chat-image-tag-save';saveTag.textContent='保存';
  const cancelTag=document.createElement('button');cancelTag.type='button';cancelTag.className='menu_button ql-chat-image-tag-cancel';cancelTag.textContent='取消';
  const editorActions=document.createElement('div');editorActions.className='ql-chat-image-editor-actions';editorActions.append(saveTag,cancelTag);editor.append(tempConfig,textarea,editorActions);
  const fillTempConfig=()=>{const c=cfg();const allCombinations=(c.combinations||[]).map((combo,i)=>({index:String(i),name:combo?.name||('组合 '+(i+1))}));tempPreset.innerHTML='<option value="">跟随默认</option><option value="viewfinder">跟随取景</option>'+allCombinations.map(item=>'<option value="'+esc(item.index)+'">'+esc(item.name)+'</option>').join('');tempSize.innerHTML='<option value="">使用默认尺寸</option><option value="832x1216">竖版 · 832 × 1216</option><option value="768x1344">长竖版 · 768 × 1344</option><option value="1024x1024">正方形 · 1024 × 1024</option><option value="1216x832">横版 · 1216 × 832</option><option value="1344x768">宽横版 · 1344 × 768</option>';const saved=String(card.dataset.qlTempCombo??'');tempPreset.value=saved; if(![...tempPreset.options].some(option=>option.value===tempPreset.value))tempPreset.value='';tempSize.value=card.dataset.qlTempSize??'';};fillTempConfig();
  controls.append(edit,reroll,remove,favorite);card.append(img,prev,next,controls,collapse,editor);if(anchor?.parentNode)anchor.parentNode.insertBefore(card,anchor);else host.append(card);
  collapse.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();const collapsed=card.classList.toggle('ql-image-collapsed');collapse.setAttribute('aria-label',collapsed?'展开图片':'折叠图片');collapse.title=collapsed?'点击展开图片':'点击折叠图片';collapse.innerHTML=(collapsed?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 10 6 6 6-6"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg>')+'<span>拾帧相册 · PHOTO ALBUM</span>';});
  edit.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();const currentUrl=card._qlCandidates[card._qlIndex]?.url||img.getAttribute('src');editor.hidden=!editor.hidden;if(!editor.hidden){fillTempConfig();textarea.value=card.dataset.qlPrompt||'';if(currentUrl)img.src=currentUrl;textarea.focus();}});
  cancelTag.addEventListener('click',()=>{textarea.value=card.dataset.qlPrompt||'';editor.hidden=true;});
  saveTag.addEventListener('click',()=>{
   const updated=textarea.value.trim();if(!updated){textarea.focus();return;}
   card.dataset.qlPrompt=updated;card.dataset.qlTempCombo=tempPreset.value;card.dataset.qlTempSize=tempSize.value;
   const record=(cfg().records||[]).find(item=>item.taskKey===taskKey);
   const matchingRecords=(cfg().records||[]).filter(item=>item.taskKey===taskKey);
   for(const record of matchingRecords){const c=cfg(),choice=String(tempPreset.value||''),current=currentCharacter();let resolved;const ctxNow=getContext();if(choice==='viewfinder')resolved=qlResolveWithNames(updated,ctxNow,t=>resolveActiveGeneration(t));else if(choice==='global')resolved=qlResolveWithNames(updated,ctxNow,t=>resolveCombinationGeneration(t,c.globalComboIndex,c));else if(choice.startsWith('bound:'))resolved=qlResolveWithNames(updated,ctxNow,t=>resolveCombinationGeneration(t,Number(choice.slice(6)),c));else{const binding=findCharacterBinding(current.id,current.name,c);resolved=qlResolveWithNames(updated,ctxNow,t=>resolveCombinationGeneration(t,binding?binding.combinationIndex:c.globalComboIndex,c));}record.basePrompt=updated;record.prompt=resolved.prompt;record.negative=resolved.negative||record.negative;record.updatedAt=Date.now();}
   if(matchingRecords.length){save();history();}
   editor.hidden=true;
   const note=card.querySelector('.ql-chat-image-tag-saved');if(note)note.remove();
   const saved=document.createElement('span');saved.className='ql-chat-image-tag-saved';saved.textContent='已保存';editor.after(saved);setTimeout(()=>saved.remove(),1600);
  });
  card._qlCandidates=[];card._qlIndex=0;
  const render=()=>{const list=card._qlCandidates;const i=card._qlIndex;if(!list.length)return;img.src=list[i].url;prev.disabled=i<=0;next.disabled=i>=list.length-1;remove.disabled=list.length<=1;remove.title=list.length<=1?'当前只有一张图片，无法删除最后一张；请使用重 Roll 生成其他图片后再删除。':'仅从正文隐藏当前图片，缓存和相册中的原图保留';const saved=(cfg().records||[]).some(item=>item.taskKey===taskKey&&sameImageSource(item.dataUrl,list[i].url)&&item.albumCharacterName);favorite.classList.toggle('is-favorite',saved);favorite.setAttribute('aria-label',saved?'取消角色相册收藏':'收藏到角色相册');favorite.title=saved?'已收藏到角色相册':'收藏到当前角色的相册';};
  const step=delta=>{const nextIndex=card._qlIndex+delta;if(nextIndex>=0&&nextIndex<card._qlCandidates.length){card._qlIndex=nextIndex;render();}};
  prev.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();step(-1);});next.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();step(1);});
  favorite.addEventListener('click',event=>{
   event.preventDefault();event.stopPropagation();
   const current=card._qlCandidates?.[card._qlIndex];if(!current?.url)return;
   const findRecs=()=>{const all=(cfg().records||[]).filter(item=>item&&sameImageSource(item.dataUrl,current.url));const strict=all.filter(item=>item.taskKey===taskKey);return strict.length?strict:all;};
   let records=findRecs();
   if(!records.length){storeChatRecord(current.url,card.dataset.qlPrompt||prompt,taskKey,recordMeta);records=findRecs();}
   if(!records.length){status('未能找到这张图片的缓存记录。');return;}
   if(records.some(item=>item.albumCharacterName)){for(const item of records){delete item.albumCharacterName;delete item.albumCharacterKey;delete item.promptEntryId;delete item.sourcePromptEntryId;delete item.sourcePromptEntryAppliedAt;item.collection='cache';}save();render();history();status('已取消收藏；图片已回到底片缓存。');return;}
   const currentChar=currentCharacter(),ctx=getContext()||{};
   const storedCharacter=typeof records[0].character==='string'?records[0].character:'';
   // 收藏的同时，如果这条消息带着标题/彩蛋聊天室，顺手拍个快照存进去，供「小剧场」页面回看。
   const messageIndexForSnapshot=records[0].messageIndex??recordMeta.messageIndex;
   // ctx.name2/currentCharacter() 在群聊或当前没有唯一"激活角色卡"时可能是空的，这时候前面
   // 几个备选全落空就会落到字面量"当前角色"兜底，导致不同时间收藏的同一个角色被拆成两份相册。
   // 再加一层更可靠的兜底：这条消息本身的 .name 字段——不管单人聊天还是群聊，酒馆都会把
   // "这条消息到底是谁说的"写进消息自己的 name 字段，比 ctx.name2 更贴近"这张图实际属于谁"。
   const messageSpeakerName=messageIndexForSnapshot!=null?String(ctx?.chat?.[Number(messageIndexForSnapshot)]?.name||'').trim():'';
   const name=String(records[0].characterName||storedCharacter||currentChar.name||recordMeta.characterName||recordMeta.character||ctx.name2||messageSpeakerName||'当前角色').trim();
   const eggSnapshot=messageIndexForSnapshot!=null?qlEggSnapshotForImageRecord(messageIndexForSnapshot,taskKey):null;
   for(const item of records){item.albumCharacterName=name;item.albumCharacterKey=currentChar.id||records[0].characterKey||'';item.collection='character-album';delete item.promptEntryId;delete item.sourcePromptEntryId;delete item.sourcePromptEntryAppliedAt;if(eggSnapshot){item.eggTitle=eggSnapshot.title;item.eggBlocks=eggSnapshot.eggBlocks;item.eggAlbumStyle=cfg().chatAlbumStyle||'follow';}}
   save();render();history();status(eggSnapshot?'已收藏到「'+name+'」角色相册，标题/聊天室也已存入「小剧场」。':'已收藏到「'+name+'」角色相册。');
  });
  let touchX=0,touchY=0;
  img.addEventListener('touchstart',e=>{const t=e.changedTouches[0];touchX=t.clientX;touchY=t.clientY;},{passive:true});
  img.addEventListener('touchend',e=>{const t=e.changedTouches[0],dx=t.clientX-touchX,dy=t.clientY-touchY;if(Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy)*1.25)step(dx<0?1:-1);},{passive:true});
  img.addEventListener('contextmenu',e=>{e.preventDefault();saveCleanImage(img.src,'shizhen-'+Date.now());});
  img.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();runChatReroll();});
  qlBindDoubleTap(img,{onDouble:()=>reroll.click(),onSingle:()=>{const src=img.currentSrc||img.src;if(src)openViewfinderImage(src);}});
  const runChatReroll=async()=>{
   if(cfg().enabled===false){status('拾帧已停用；请先在偏好设置中重新启用插件。');return;}
   // 兼容旧版或中断请求留下的永久 busy 锁；旧锁没有时间戳时立即恢复。
   const busySince=Number(card.dataset.qlBusySince)||0;
   if(card.dataset.qlBusy==='1'&&busySince&&Date.now()-busySince<120000)return;
   if(card.dataset.qlBusy==='1'&&(!busySince||Date.now()-busySince>=120000)){card.dataset.qlBusy='0';card.dataset.qlBusySince='0';}
   const currentPrompt=String(card.dataset.qlPrompt||'').trim();
   if(currentPrompt&&!(qlBodyMangaV5Active()&&qlLooksLikeMangaV5Prompt(currentPrompt))&&!await qlGuardMissingNames(currentPrompt,getContext()))return;
   if(!currentPrompt){qlAlert('这张图片没有找到可用的画面提示词，请点击“修改 tag”检查。');return;}
   const rerollKey=taskKey+':reroll:'+Date.now()+':'+Math.random().toString(36).slice(2,7);
   let candidate;
   try{candidate=triggerRegistry.begin(rerollKey,{prompt:currentPrompt,source:'chat-reroll',...recordMeta});}
   catch(error){console.error('[拾帧 Lite] 重 Roll 任务初始化失败',error);qlAlert('重 Roll 未启动：'+(error?.message||String(error)));return;}
   if(!candidate?.accepted){console.warn('[拾帧 Lite] 重 Roll 任务被拒绝',candidate);qlAlert('重 Roll 任务暂时被拦截，请再点一次。');return;}
   triggerRegistry.markRunning(rerollKey);card.dataset.qlBusy='1';card.dataset.qlBusySince=String(Date.now());reroll.disabled=true;
   try{if(typeof navigator!=='undefined'&&typeof navigator.vibrate==='function')navigator.vibrate([45,35,45]);}catch{}
   const old=reroll.innerHTML;reroll.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.64 5.64l2.12 2.12M16.24 16.24l2.12 2.12M18.36 5.64l-2.12 2.12M7.76 16.24l2.12 2.12"/></svg>';
   try{
    syncViewfinderSizeToConfig();const c=cfg(),old={width:c.naiWidth,height:c.naiHeight,size:c.size};
    try{
     const tempValue=String(card.dataset.qlTempCombo??'');
     let generation;
     if(tempValue==='viewfinder'){
      generation=qlResolveWithNames(currentPrompt,getContext(),text=>resolveActiveGeneration(text));
      const activeCombo=c.activeConfigMode!=='separate'&&Number(c.activeComboIndex)>=0?c.combinations[Number(c.activeComboIndex)]:null;
      const presetIndex=activeCombo?Number(activeCombo.artistIndex??-1):Number(c.activePresetIndex??-1);
      generation.presetIndex=presetIndex;generation.preset=presetIndex>=0?c.presets[presetIndex]:null;
     }else if(tempValue==='global'){
      generation=qlResolveWithNames(currentPrompt,getContext(),text=>resolveCombinationGeneration(text,c.globalComboIndex,c));
     }else if(tempValue.startsWith('bound:')){
      const chosen=Number(tempValue.slice(6));
      generation=qlResolveWithNames(currentPrompt,getContext(),text=>resolveCombinationGeneration(text,Number.isInteger(chosen)&&c.combinations[chosen]?chosen:-1,c));
     }else if(/^\d+$/.test(tempValue)&&c.combinations[Number(tempValue)]){
      generation=qlResolveWithNames(currentPrompt,getContext(),text=>resolveCombinationGeneration(text,Number(tempValue),c));
     }else{
      generation=resolveChatImageGeneration(currentPrompt,getContext());
     }
     const dims=String(card.dataset.qlTempSize||'').split('x').map(Number);
     if(dims.length===2&&dims.every(n=>Number.isFinite(n)&&n>0)){if(c.provider==='novelai'||c.provider==='novelai-thirdparty'){c.naiWidth=dims[0];c.naiHeight=dims[1];}else c.size=card.dataset.qlTempSize;}
     const tempDims=dims.length===2&&dims.every(n=>Number.isFinite(n)&&n>0);
     const fresh=await requestImage(generation.prompt,generation.negative,generation.vibe,generation.naiPromptData||null,null,tempDims?'':(generation.sizeOverride||''));
     storeChatRecord(fresh,currentPrompt,taskKey,recordMeta,generation);
     card._qlCandidates.push({url:fresh,at:Date.now()});card._qlIndex=card._qlCandidates.length-1;render();
    }finally{c.naiWidth=old.width;c.naiHeight=old.height;c.size=old.size;save();}
    triggerRegistry.markSucceeded(rerollKey,rerollKey+':candidate:'+Date.now());
   }catch(error){
    try{triggerRegistry.markFailed(rerollKey,error?.message||String(error));}catch{}
    console.error('[拾帧 Lite] 正文图片重 Roll 失败',error);
    qlAlert('拾帧重 Roll 失败：'+(error?.message||String(error)));
   }finally{card.dataset.qlBusy='0';card.dataset.qlBusySince='0';reroll.disabled=false;reroll.innerHTML=old;}
  };
  reroll.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();runChatReroll();});
  card._qlRender=render;
 }
 card.dataset.qlPrompt=String(prompt||card.dataset.qlPrompt||'');
 applyChatAlbumStyle(card,cfg().chatAlbumStyle||'follow');applyChatTheme(card);
 if(!card._qlCandidates.some(item=>item.url===url)){card._qlCandidates.push({url,at:Date.now()});card._qlIndex=card._qlCandidates.length-1;}
 card._qlRender?.();
 return card;
}
function snapshotConfig(prompt, negativeOverride){
 const c=cfg();
 return {
  provider:c.provider, endpoint:c.provider==='openai'?c.endpoint:(c.provider==='novelai-thirdparty'?c.naiThirdEndpoint:''), model:c.provider!=='openai'?c.naiModel:c.model,
  size:c.provider!=='openai'?(c.naiWidth+'x'+c.naiHeight):c.size,
  quality:c.provider==='openai'?c.quality:null,
  negative:negativeOverride??c.negative??'',
  nai:c.provider!=='openai'?{steps:c.naiSteps,scale:c.naiScale,cfgRescale:c.naiCfgRescale,width:c.naiWidth,height:c.naiHeight,sampler:c.naiSampler,scheduler:c.naiScheduler}:null
 };
}

function sameImageSource(a,b){if(!a||!b)return false;const normalize=value=>{const text=String(value).trim();if(/^data:/i.test(text)||/^https?:\/\//i.test(text))return text;const path=text.startsWith('/')?text:'/'+text;try{return new URL(path,window.location.origin).href;}catch{return text;}};return normalize(a)===normalize(b);}
function normalizeTavernImagePath(path){
 const value=String(path||'').trim();
 if(!value)throw new Error('酒馆图片上传接口没有返回文件路径。');
 if(/^(?:https?:)?\/\//i.test(value)||/^data:image\//i.test(value))return value;
 return value.startsWith('/')?value:'/'+value.replace(/^\.\//,'');
}
// 拾帧自己的版本检查/更新：直接借酒馆自己管理扩展用的那两个接口（跟"扩展"面板里手动点更新是同一套），
// 省得她每次卡住/崩了都要去 termux 里敲 git pull。/version 只会 fetch 远端、不动代码；/update 真的会拉取。
async function qlCheckExtensionVersion(){
 const response=await fetch('/api/extensions/version',{method:'POST',headers:{'Content-Type':'application/json',...getRequestHeaders(window.token)},body:JSON.stringify({extensionName:EXT_FOLDER_NAME,global:false})});
 if(!response.ok)throw new Error('检查更新失败（HTTP '+response.status+'，文件夹名：'+EXT_FOLDER_NAME+'）');
 return await response.json();
}
async function qlPullExtensionUpdate(){
 const response=await fetch('/api/extensions/update',{method:'POST',headers:{'Content-Type':'application/json',...getRequestHeaders(window.token)},body:JSON.stringify({extensionName:EXT_FOLDER_NAME,global:false})});
 if(!response.ok)throw new Error('拉取更新失败（HTTP '+response.status+'）');
 return await response.json();
}
async function persistImageToTavern(src,taskKey='image'){
 if(typeof src!=='string'||!/^data:image\//i.test(src))return src;
 const comma=src.indexOf(',');
 if(comma<0)throw new Error('图片缓存不是有效的 Data URL。');
 const mime=(src.slice(0,comma).match(/^data:(image\/[a-z0-9.+-]+)/i)||[])[1];
 const format=String(mime||'image/png').split('/')[1].toLowerCase().replace('jpeg','jpg');
 const allowed=new Set(['png','jpg','webp','gif','bmp','jfif']);
 if(!allowed.has(format))throw new Error('酒馆图片目录暂不支持此格式：'+format);
 const base64=src.slice(comma+1).replace(/\s/g,'');
 const safe=String(taskKey||'image').replace(/[^a-z0-9_-]/gi,'').slice(-32)||'image';
 const response=await fetch('/api/images/upload',{
  method:'POST',
  headers:{'Content-Type':'application/json',...getRequestHeaders(window.token)},
  body:JSON.stringify({image:base64,format,filename:'shizhen-'+safe+'-'+Date.now()})
 });
 if(!response.ok)throw new Error('酒馆图片保存失败（HTTP '+response.status+'）。');
 const result=await response.json();
 return normalizeTavernImagePath(result.path);
}
// ===== 清缓存时顺手把酒馆硬盘上的图也删掉 =====
// 之前"清理缓存/彻底清空/合并重复/自动保留上限"这几个操作，都只是把记录从 cfg().records 里摘掉，
// 从来没调用酒馆自己的 /api/images/delete 把已经转存到 user/images 目录下的真实文件也删掉——
// 这才是"明明一直在清缓存，酒馆 user/images 目录却还是越滚越大"的真正原因。这里补上：
// 真正从酒馆硬盘上删除文件时，先核对一遍"摘掉的这些记录里引用的文件路径，有没有被别的还保留着的
// 记录（比如判重时留下的那张）引用"，避免误删还在用的图；只处理已经转存成酒馆服务器路径的
// dataUrl/thumb（data: 开头的内嵌图、http(s) 外链都跳过，不是酒馆自己存的文件）。删除失败（网络抖动、
// 酒馆版本没有这个接口等）只打印警告，绝不影响记录本身已经清理掉这件事。
async function qlDeleteTavernFile(filePath){
 if(typeof filePath!=='string'||!filePath||/^data:|^https?:\/\//i.test(filePath))return;
 try{
  const response=await fetch('/api/images/delete',{method:'POST',headers:{'Content-Type':'application/json',...getRequestHeaders(window.token)},body:JSON.stringify({path:filePath})});
  if(!response.ok&&response.status!==404)console.warn('[拾帧] 删除酒馆硬盘旧图失败（记录本身已正常清理，只是磁盘空间没回收）',filePath,response.status);
 }catch(e){console.warn('[拾帧] 删除酒馆硬盘旧图失败（记录本身已正常清理，只是磁盘空间没回收）',filePath,e);}
}
function qlPurgeDroppedRecordFiles(dropped,keptRecords){
 try{
  if(!Array.isArray(dropped)||!dropped.length)return;
  const stillReferenced=new Set();
  for(const r of keptRecords||[]){if(!r)continue;if(r.dataUrl)stillReferenced.add(r.dataUrl);if(r.thumb)stillReferenced.add(r.thumb);}
  const paths=new Set();
  for(const r of dropped){if(!r)continue;if(r.dataUrl&&!stillReferenced.has(r.dataUrl))paths.add(r.dataUrl);if(r.thumb&&!stillReferenced.has(r.thumb))paths.add(r.thumb);}
  (async()=>{for(const p of paths)await qlDeleteTavernFile(p);})();
 }catch(e){console.warn('[拾帧] 批量清理酒馆硬盘旧图时出错',e);}
}

// ===== 消息锚定：把图片记录的 uid 写进聊天消息自己的 extra 里（参考智绘姬：图片跟着消息走，而不是只靠楼层号 / 聊天 ID / 时间戳去对）=====
// 结构：message.extra.shizhen_images[swipe:提示词哈希:同提示词序号]=[uid…]。刷新、改聊天名、分支、时间戳变化都不影响找回。
function qlPromptHash(prompt){
 const t=String(prompt||'').trim().replace(/\s+/g,' ');
 let h=2166136261;for(let i=0;i<t.length;i++){h^=t.charCodeAt(i);h=Math.imul(h,16777619);}
 return (h>>>0).toString(36);
}
function qlLinkKey(message,prompt,sameOrdinal){return String(message?.swipe_id??0)+':'+qlPromptHash(prompt)+':'+(sameOrdinal||0);}
let qlSaveChatTimer=null;
function qlSaveChatSoon(){
 clearTimeout(qlSaveChatTimer);
 qlSaveChatTimer=setTimeout(()=>{try{const c=getContext();const f=c?.saveChat||c?.saveChatConditional;if(typeof f==='function')f.call(c);}catch(e){console.warn('[拾帧] 保存聊天失败',e);}},900);
}
function qlLinkRecordToMessage(record,messageIndex,prompt,sameOrdinal){
 try{
  const m=getContext()?.chat?.[Number(messageIndex)];if(!m||!record)return;
  const uid=qlUidOf(record);
  m.extra=m.extra&&typeof m.extra==='object'?m.extra:{};
  const store=m.extra.shizhen_images=m.extra.shizhen_images&&typeof m.extra.shizhen_images==='object'?m.extra.shizhen_images:{};
  const key=qlLinkKey(m,prompt,sameOrdinal);
  const arr=store[key]=Array.isArray(store[key])?store[key]:[];
  if(!arr.includes(uid)){arr.push(uid);qlSaveChatSoon();}
 }catch(e){console.warn('[拾帧] 写入消息锚点失败',e);}
}
function qlLinkedRecords(messageIndex,prompt,sameOrdinal,source){
 try{
  const m=getContext()?.chat?.[Number(messageIndex)];const store=m?.extra?.shizhen_images;if(!store)return [];
  const uids=store[qlLinkKey(m,prompt,sameOrdinal)];if(!Array.isArray(uids)||!uids.length)return [];
  const set=new Set(uids);
  return (cfg().records||[]).filter(r=>r&&r.uid&&set.has(r.uid)&&r.dataUrl&&!r.hiddenInChat&&(r.source||'chat')===source);
 }catch{return [];}
}
// 正文第 n 个标记：同一消息里提示词相同的标记，按先后给序号，避免相同提示词的几张图互相串。
function qlSameOrdinalInMessage(message,ordinal){
 try{
  const list=markers(message.mes||'');const target=list[ordinal];if(!target)return 0;
  const norm=x=>String(x||'').trim().replace(/\s+/g,' ');
  let n=0;for(let i=0;i<ordinal;i++)if(norm(list[i].prompt)===norm(target.prompt))n++;
  return n;
 }catch{return 0;}
}
function qlStatusbarLinkMeta(frame,prompt){
 let idx=NaN,ord=0;
 try{
  const mes=mesElementOf(frame);idx=mes?Number(mes.getAttribute('mesid')):NaN;
  const doc=frame.ownerDocument||document;
  const scope=doc===document?(mes||document):doc;
  const same=Array.from(scope.querySelectorAll('[class~="scanning"]')).filter(el=>statusbarPromptForTarget(el)===prompt);
  ord=Math.max(0,same.indexOf(frame));
 }catch{}
 return {messageIndex:Number.isInteger(idx)?idx:undefined,linkPrompt:prompt,linkOrdinal:ord};
}
// 缓存记录自动上限：超过上限时从最旧的开始删；相册/图集里的照片、正文每格当前的图不删。
// 诊断「settings.json 怎么又变这么大了」：按设置里每个顶层字段分别算一下 JSON 序列化之后的体积，
// 揪出真正占大头的是哪个数组/哪条记录——不用靠猜，也不用她把几十MB的 settings.json 导出来发给我看。
function qlDiagnoseSettingsSize(){
 try{
  const s=cfg();
  const byteLen=v=>{try{return new Blob([JSON.stringify(v)]).size;}catch{return (JSON.stringify(v)||'').length;}};
  const fmt=n=>n>=1024*1024?(n/1024/1024).toFixed(2)+'MB':n>=1024?(n/1024).toFixed(1)+'KB':n+'B';
  const total=byteLen(s);
  const rows=Object.keys(s).map(key=>{const v=s[key];return {key,size:byteLen(v),count:Array.isArray(v)?v.length:null};}).sort((a,b)=>b.size-a.size).slice(0,15);
  const lines=['拾帧设置总体积：约 '+fmt(total)+'（JSON 序列化后，实际 settings.json 里酒馆自己的东西不止这些）','','体积最大的前 15 项：'];
  for(const r of rows)lines.push('· '+r.key+'：约 '+fmt(r.size)+(r.count!=null?'（'+r.count+' 条）':''));
  if(Array.isArray(s.vibePool)&&s.vibePool.length){
   const big=s.vibePool.map(p=>({name:p?.name||'未命名',size:byteLen(p)})).sort((a,b)=>b.size-a.size).slice(0,5);
   lines.push('','vibePool 最大的几条（共 '+s.vibePool.length+' 条，目前没有数量上限和自动瘦身）：');
   for(const b of big)lines.push('· '+b.name+'：约 '+fmt(b.size));
  }
  if(Array.isArray(s.characters)&&s.characters.length){
   const big=s.characters.filter(p=>p&&(p.thumb||p.thumbFull)).map(p=>({name:p?.name||p?.characterName||'未命名',size:byteLen(p)})).sort((a,b)=>b.size-a.size).slice(0,5);
   if(big.length){lines.push('','角色词库里带头像、体积最大的几条（共 '+s.characters.length+' 条，上限 100）：');for(const b of big)lines.push('· '+b.name+'：约 '+fmt(b.size));}
  }
  qlAlert(lines.join('\n'));
 }catch(e){qlAlert('诊断设置体积出错了：'+(e?.message||String(e)));}
}
function qlTrimRecords(c=cfg()){
 const max=Number(c.recordLimit??800);const recs=c.records||[];
 if(!Number.isFinite(max)||max<=0||recs.length<=max)return 0;
 const best=new Map(),keepLatest=new Set();
 for(const r of recs){if(!r||!r.dataUrl||!r.taskKey)continue;const src=r.source||'chat';if(src!=='chat'&&src!=='statusbar')continue;const k=(r.chatId||'')+'|'+String(r.taskKey).replace(/:manual:\d+$/,'');const o=best.get(k);if(!o||(r.at||0)>(o.at||0))best.set(k,r);}
 for(const r of best.values())keepLatest.add(r);
 // 2026-12-26 收紧：之前"每个槽位留最新一张"是硬保护，不管总数多少都不清，导致聊天/角色多的时候
 // 光是"各留一张最新"就能把总数顶到上限的好几倍（实测 800 的上限、实际留了 2877 条）。收藏到相册/
 // 图集的照片仍然任何时候都不清；"槽位最新图"改成优先保护，真清不到位（总数还是超）时也按"旧的先清"
 // 一起处理——代价是正文里很久没刷新过的格子，清到之后重新打开聊天需要重新生成，但体积能真正封顶。
 const favorite=r=>!r||r.albumCharacterName||isPromptGalleryRecord(r,c);
 let over=recs.length-max;if(over<=0)return 0;
 const regularDroppable=recs.filter(r=>!favorite(r)&&!keepLatest.has(r)).sort((a,b)=>(a.at||0)-(b.at||0));
 const drop=new Set(regularDroppable.slice(0,over));
 if(drop.size<over){
  const slotDroppable=[...keepLatest].filter(r=>!favorite(r)).sort((a,b)=>(a.at||0)-(b.at||0));
  for(const r of slotDroppable.slice(0,over-drop.size))drop.add(r);
 }
 if(!drop.size)return 0;
 c.records=recs.filter(r=>!drop.has(r));
 qlPurgeDroppedRecordFiles([...drop],c.records);
 return drop.size;
}
function storeChatRecord(url,prompt,taskKey,meta={},generationOverride=null){
 const c=cfg();
 { const dup=(c.records||[]).find(r=>r&&r.taskKey===taskKey&&r.dataUrl&&sameImageSource(r.dataUrl,url)); if(dup){ console.info('[拾帧] 同一格子已有一模一样的缓存，跳过重复保存'); return dup; } }
 const resolved=generationOverride||resolveActiveGeneration(prompt);
 const presetIndex=generationOverride?Number(generationOverride.presetIndex??-1):Number(c.activePresetIndex??-1);
 const preset=generationOverride?generationOverride.preset:(presetIndex>=0?c.presets[presetIndex]:null);
 const vibe=resolved.vibe;
 const record={
  id:taskKey+':'+Date.now(),at:Date.now(),prompt:resolved.prompt,naiPromptData:resolved.naiPromptData&&Array.isArray(resolved.naiPromptData.characters)&&resolved.naiPromptData.characters.length?{basePrompt:String(resolved.naiPromptData.basePrompt||''),characters:resolved.naiPromptData.characters.map(x=>({key:x.key,prompt:x.prompt}))}:null,basePrompt:prompt,negative:qlWithExtraNeg(resolved.negative||c.negative||'',c),
  provider:c.provider,model:c.provider!=='openai'?c.naiModel:c.model,
  size:c.provider!=='openai'?(c.naiWidth+'x'+c.naiHeight):c.size,
  quality:c.provider==='openai'?c.quality:null,dataUrl:url,characterName:meta.characterName||getContext()?.name2||null,characterKey:meta.characterKey??getContext()?.characterId??null,
  // 画师串正文/负向词已经原样拼在最终 prompt/negative 里了，这里只留名字+索引用于显示和定位，
  // 不再重复存一份全文——这是2026-12-14排查"settings.json 66M 把酒馆内存撑爆"时发现的最大冗余项，
  // 同一条画师串被成千上万条记录各自存一份全文，纯浪费。生成参数快照(config)同理，意义不大但占地方，直接不存。
  preset:preset?{name:preset.name||'',index:presetIndex,source:preset.source||'local'}:null,
  vibe:vibe?{name:vibe.name||'',entries:(vibe.entries||[]).map(entry=>({name:entry.name||'',strength:entry.strength??0.6}))}:null,
  source:meta.source||'chat',collection:'cache',
  messageIndex:meta.messageIndex,mesStamp:meta.mesStamp??((meta.source||'chat')==='chat'?messageStamp(meta.messageIndex):''),taskKey,character:meta.character||null,chatId:getContext()?.chatId||null,promptEntryId:meta.promptEntryId||null,sourcePromptEntryId:meta.sourcePromptEntryId||meta.promptEntryId||null
 };
 c.records.unshift(record);qlUidOf(record);try{qlTrimRecords(c);}catch{}
 try{
  const src=record.source||'chat';
  if(src==='chat'&&Number.isInteger(Number(meta.messageIndex))){
   const m=getContext()?.chat?.[Number(meta.messageIndex)];
   const ord=Number(String(taskKey).split(':edited:')[0].split(':').pop());
   if(m&&Number.isInteger(ord)){const mk=markers(m.mes||'')[ord];if(mk)qlLinkRecordToMessage(record,meta.messageIndex,mk.prompt,qlSameOrdinalInMessage(m,ord));}
  }else if(src==='statusbar'&&Number.isInteger(Number(meta.messageIndex))&&meta.linkPrompt){
   qlLinkRecordToMessage(record,meta.messageIndex,meta.linkPrompt,meta.linkOrdinal||0);
  }
 }catch(e){console.warn('[拾帧] 消息锚点失败',e);}
 save();history();
 if(typeof url==='string'&&/^data:image\//i.test(url)){
  persistImageToTavern(url,taskKey).then(path=>{
   if(record.dataUrl!==url)return;
   record.dataUrl=path;
   for(const card of document.querySelectorAll('.ql-chat-image,.ql-statusbar-card')){
    if(card.dataset.qlTask!==taskKey||!Array.isArray(card._qlCandidates))continue;
    for(const candidate of card._qlCandidates)if(candidate.url===url)candidate.url=path;
    card._qlRender?.();
   }
   save();history();
  }).catch(error=>console.error('[拾帧] 新图片转存失败，原图仍保留在设置中。',error));
 }
 return record;
}

let qlLegacyMigrationPromise=null;
async function migrateLegacyImageRecords(){
 if(qlLegacyMigrationPromise)return qlLegacyMigrationPromise;
 qlLegacyMigrationPromise=(async()=>{
  const settings=cfg();
  settings.records=Array.isArray(settings.records)?settings.records:[];
  settings.albumPhotos=Array.isArray(settings.albumPhotos)?settings.albumPhotos:[];
  // 旧版本曾把角色相册照片单独放在 albumPhotos；当前相册读取 records。
  // 迁移时把旧相册项并入 records，尽量合并到同图记录而不是制造重复底片。
  for(const legacy of settings.albumPhotos){
   if(!legacy||typeof legacy.dataUrl!=='string'||!legacy.dataUrl)continue;
   const existing=settings.records.find(item=>item&&sameImageSource(item.dataUrl,legacy.dataUrl));
   const favoriteName=String(legacy.albumCharacterName||legacy.characterName||legacy.character||'当前角色').trim();
   const favoriteKey=legacy.albumCharacterKey||legacy.characterKey||'';
   if(existing){
    if(!existing.albumCharacterName)existing.albumCharacterName=favoriteName;
    if(!existing.albumCharacterKey&&favoriteKey)existing.albumCharacterKey=favoriteKey;
    for(const [key,value] of Object.entries(legacy))if(existing[key]==null&&value!=null)existing[key]=value;
   }else{
    settings.records.push({...legacy,albumCharacterName:favoriteName,albumCharacterKey:favoriteKey});
   }
  }
  const collections=[
   {name:'影像缓存',records:settings.records},
   {name:'角色相册',records:settings.albumPhotos}
  ];
  const pending=collections.flatMap(collection=>collection.records
   .filter(record=>typeof record?.dataUrl==='string'&&/^data:image\//i.test(record.dataUrl))
   .map(record=>({record,collection:collection.name})));
  if(!pending.length){console.info('[拾帧] 没有需要迁移的旧图片。');return {migrated:0,remaining:0};}
  console.info('[拾帧] 开始迁移 '+pending.length+' 张旧图片到酒馆图片目录。');
  let migrated=0;
  const migratedPaths=new Map();
  for(const entry of pending){
   const record=entry.record,oldUrl=record.dataUrl;
   try{
    let path=migratedPaths.get(oldUrl);
    if(!path){path=await persistImageToTavern(oldUrl,record.taskKey||record.id||record.at);migratedPaths.set(oldUrl,path);}
    if(record.dataUrl===oldUrl)record.dataUrl=path;
    for(const card of document.querySelectorAll('.ql-chat-image,.ql-statusbar-card')){
     if(card.dataset.qlTask!==record.taskKey||!Array.isArray(card._qlCandidates))continue;
     for(const candidate of card._qlCandidates)if(candidate.url===oldUrl)candidate.url=path;
     card._qlRender?.();
    }
    migrated++;
    if(migrated%5===0){
     save();
     status('正在迁移旧图片：'+migrated+'/'+pending.length+' 张。');
     console.info('[拾帧] 图片迁移进度：'+migrated+'/'+pending.length);
    }
   }catch(error){
    save();history();
    console.error('[拾帧] 图片迁移暂停；未成功的原图仍保留在设置中。',error);
    status('图片迁移已暂停：已迁移 '+migrated+' 张，剩余图片保留原数据。请检查酒馆服务端后重试。');
    return {migrated,remaining:pending.length-migrated,error};
   }
  }
  save();history();
  status('图片迁移完成：'+migrated+' 张图片已转存到酒馆图片目录。');
  console.info('[拾帧] 图片迁移完成：'+migrated+' 张。');
  return {migrated,remaining:0};
 })();
 return qlLegacyMigrationPromise;
}

// 提示词图集（s.prompts）里的预览图之前存的是用户选图时的原图 base64，既没缩图也没转存成文件——
// 2026-12-26 排查"settings.json 又暴涨"时发现的另一个大头：才几条就能占大几百KB到1MB一条。
// 这里跟 records 的图片一样处理：缩成小图再转存成酒馆服务器文件，只在设置里留个路径。
let qlLegacyPromptMigrationPromise=null;
async function migrateLegacyPromptImages(){
 if(qlLegacyPromptMigrationPromise)return qlLegacyPromptMigrationPromise;
 qlLegacyPromptMigrationPromise=(async()=>{
  const settings=cfg();
  settings.prompts=Array.isArray(settings.prompts)?settings.prompts:[];
  const pending=settings.prompts.filter(p=>p&&typeof p.image==='string'&&/^data:image\//i.test(p.image));
  if(!pending.length)return {migrated:0,remaining:0};
  console.info('[拾帧] 开始把 '+pending.length+' 条提示词图集预览图转存到酒馆图片目录。');
  let migrated=0;
  for(const p of pending){
   try{
    const shrunk=await qlThumbFromSrc(p.image);
    p.image=await persistImageToTavern(shrunk,'prompt-'+String(p.id||Date.now()));
    migrated++;
   }catch(error){console.warn('[拾帧] 提示词预览图转存失败，先保留原图。',p?.name,error);}
  }
  if(migrated){save();try{renderLibrary();}catch{}}
  console.info('[拾帧] 提示词预览图转存完成：'+migrated+'/'+pending.length+' 条。');
  return {migrated,remaining:pending.length-migrated};
 })();
 return qlLegacyPromptMigrationPromise;
}

// vibePool（Vibe 参考图池）里的 thumb 只是列表里给人看的小预览图，跟真正用来生成的 image / raw
// （NAI 的参考图/编码数据，发给接口用的，不能动、不能压缩，压了会改变 Vibe Transfer 的实际效果）
// 是两回事。2026-12-29 排查"保存设置时后端 Node 内存爆掉"时确认的：thumb 之前既没缩图也没转存
// 文件，这里只转存 thumb 这一个字段，image/raw 原样保留，不影响任何已保存 Vibe 的生成效果。
let qlLegacyVibeThumbMigrationPromise=null;
async function migrateLegacyVibeThumbs(){
 if(qlLegacyVibeThumbMigrationPromise)return qlLegacyVibeThumbMigrationPromise;
 qlLegacyVibeThumbMigrationPromise=(async()=>{
  const settings=cfg();
  settings.vibePool=Array.isArray(settings.vibePool)?settings.vibePool:[];
  const pending=settings.vibePool.filter(p=>p&&typeof p.thumb==='string'&&/^data:image\//i.test(p.thumb));
  if(!pending.length)return {migrated:0,remaining:0};
  console.info('[拾帧] 开始把 '+pending.length+' 条 Vibe 预览图转存到酒馆图片目录（不影响 image/raw 编码数据）。');
  let migrated=0;
  for(const p of pending){
   try{
    const shrunk=await qlMakeThumbFromDataUrl(p.thumb);
    p.thumb=await persistImageToTavern(shrunk,'vibe-'+String(p.id||Date.now()));
    migrated++;
   }catch(error){console.warn('[拾帧] Vibe 预览图转存失败，先保留原图。',p?.name,error);}
  }
  if(migrated){save();try{qlRenderVibeArea();}catch{}}
  console.info('[拾帧] Vibe 预览图转存完成：'+migrated+'/'+pending.length+' 条。');
  return {migrated,remaining:pending.length-migrated};
 })();
 return qlLegacyVibeThumbMigrationPromise;
}

async function runInlineImageTrigger(button,entry){
  if(cfg().enabled===false){status('拾帧已停用；请先在偏好设置中重新启用插件。');return;}
 if(!button||button.dataset.qlBusy==='1'||button.dataset.qlDone==='1')return;
 // 优先用按钮当前的 dataset：刷新/重扫时 taskKey 可能被原地修正（见 processLatestAssistantMessage 的 markerKey 兜底），
 // 这个值比点击时闭包里捕获的旧 entry 更新，避免拿着过期 taskKey 去生成。
 const prompt=String(button.dataset.qlPrompt||entry?.prompt||'').trim();
 let taskKey=String(button.dataset.qlTrigger||entry?.taskKey||'');
 if(!prompt||!taskKey)return;
 if(!(qlBodyMangaV5Active()&&qlLooksLikeMangaV5Prompt(prompt))&&!await qlGuardMissingNames(prompt,getContext()))return;
 // 编辑消息会让酒馆重建正文 DOM。若该 marker 曾经成功生图，重新出现的按钮应可再次使用，而不是被旧成功状态永久锁住。
 if(triggerRegistry.get(taskKey)?.status==='succeeded')taskKey=taskKey+':edited:'+Date.now();
 const accepted=triggerRegistry.begin(taskKey,{prompt,source:'chat-button',messageIndex:entry.messageIndex,markerOrdinal:entry.markerOrdinal});
 if(!accepted.accepted)return;
 triggerRegistry.markRunning(taskKey);
 button.dataset.qlBusy='1';button.disabled=true;button.textContent='生成中…';
 const statusNode=document.createElement('span');statusNode.className='ql-chat-image-status';statusNode.textContent='正在提交给 NAI 生图…（点这里取消）';statusNode.style.cursor='pointer';statusNode.onclick=()=>qlCancelAllImages();button.after(statusNode);
 try{
  const context=getContext();
  const meta={messageIndex:entry.messageIndex,character:context?.name||null,characterName:context?.name2||null,characterKey:context?.characterId??null,chatId:context?.chatId||null};
  const generation=resolveChatImageGeneration(prompt,context);
  const url=await requestImage(generation.prompt,generation.negative,generation.vibe,generation.naiPromptData||null,null,generation.sizeOverride||'');
  const host=button.closest('.mes_text')||document.querySelector('.mes[mesid="'+entry.messageIndex+'"] .mes_text');
  if(!host)throw new Error('找不到原消息正文，图片已生成但无法插入原消息。');
  const card=addMessageImage(host,url,prompt,taskKey,meta);
  if(card)button.after(card);
  button.remove();statusNode.remove();
  storeChatRecord(url,prompt,taskKey,meta,generation);
  triggerRegistry.markSucceeded(taskKey,taskKey+':candidate:'+Date.now());
 }catch(error){
  triggerRegistry.markFailed(taskKey,error?.message||String(error));
  button.dataset.qlBusy='0';button.disabled=false;button.textContent='重试生图';
  statusNode.remove();
  qlAlert('拾帧生成失败：'+(error?.message||String(error)));
 }finally{if(button.isConnected)button.dataset.qlBusy='0';}
}
// 刷新页面时消息 DOM 往往比 chatId 更早就绪：此时按 chatId 去匹配已保存的图片会全部落空，已出的图就被显示成按钮。
// chatId 还没就绪就稍后再扫一次（最多 10 次），等它就绪后图片会自动恢复，不必再点小铅笔。
let qlScanRetryCount=0,qlScanRetryTimer=null;
function qlDiagnoseRestore(){
 const context=getContext(),chat=context?.chat;
 if(!Array.isArray(chat)||!chat.length)return '当前没有打开聊天。';
 const lines=['聊天ID：'+(context.chatId||'（未就绪）'),'已存图片记录：'+(cfg().records||[]).length+' 条'];
 let shown=0,total=0,ok=0;
 for(let mi=0;mi<chat.length;mi++){
  const m=chat[mi];if(!m||m.is_user||m.is_system||typeof m.mes!=='string')continue;
  const found=markers(m.mes);if(!found.length)continue;
  const stamp=messageStamp(mi);
  found.forEach((marker,ord)=>{
   total++;
   const key=makeTriggerId({chatId:context.chatId||'chat',messageId:String(mi)+':'+String(m.swipe_id??0),markerIndex:ord});
   const same=(cfg().records||[]).filter(r=>r&&Number(r.messageIndex)===mi&&(r.source||'chat')==='chat');
   const hit=same.filter(r=>r.dataUrl&&!r.hiddenInChat&&String(r.taskKey||'').startsWith(key)&&(!r.chatId||r.chatId===(context.chatId||'')));
   if(hit.length){ok++;return;}
   if(shown>=6)return;shown++;
   const why=!same.length?'没有任何这一楼的图片记录':same.map(r=>'记录['+String(r.taskKey||'无key')+'] 聊天ID'+(r.chatId?(r.chatId===context.chatId?'一致':'不一致:'+r.chatId):'无')+' 戳'+(r.mesStamp?(r.mesStamp===stamp?'一致':'不一致'):'无')+(r.hiddenInChat?' 已从正文隐藏':'')+(r.dataUrl?'':' 无图片数据')).join('；');
   lines.push('第'+mi+'楼第'+(ord+1)+'个：期望key '+key+' → '+why);
  });
 }
 lines.splice(2,0,'正文图片标记共 '+total+' 个，能对上记录的 '+ok+' 个');
 return lines.join('\n');
}
function qlScheduleScanRetry(){
 if(qlScanRetryTimer||qlScanRetryCount>=10)return;
 qlScanRetryCount++;
 qlScanRetryTimer=setTimeout(()=>{qlScanRetryTimer=null;processLatestAssistantMessage().catch(e=>console.warn('[拾帧 Lite] 重扫失败',e));},700);
}
async function processLatestAssistantMessage(opts={}){
  if(cfg().enabled===false)return;
 // allowAutoDraw：只有「这条新消息刚生成完」这个入口（GENERATION_ENDED）会传 true。
 // 其余入口（翻页/切换聊天/编辑保存/定时兜底扫描/刚进聊天的补扫）都不传，避免一打开旧聊天
 // 就把历史里所有没点过的按钮自动点一遍、偷偷生出一堆图。
 const allowAutoDraw=opts.allowAutoDraw===true&&cfg().autoDrawOnComplete===true;
 // 清理旧版本遗留在正文图片下方的失败提示；当前失败统一用弹窗，不在图片卡片内留错。
 document.querySelectorAll('.ql-chat-image-status').forEach(node=>{if(/生成失败|HTTP\s*429|Concurrent generation is locked/i.test(node.textContent||''))node.remove();});
 const context=getContext();
 const chat=context?.chat;
 if(!Array.isArray(chat)||!chat.length)return;
 if(!context?.chatId)qlScheduleScanRetry();else qlScanRetryCount=0;
 // 不只扫描最后一条消息：酒馆可能在扩展加载前已渲染消息，也可能在重绘时延迟更新 DOM。
 for(let messageIndex=0;messageIndex<chat.length;messageIndex++){
  const message=chat[messageIndex];
  if(!message||message.is_user||message.is_system||typeof message.mes!=='string')continue;
  // 往右翻到“新的一页”（重 Roll）时，酒馆会先把 swipe_id 加一、正文区改成“...”并发出 MESSAGE_SWIPED，
  // 但 message.mes 仍是上一页的旧文本，直到新回复开始出字才被替换（失败则翻回上一页）。
  // 这时 swipe_id 指向的 swipes 槽位还不存在；照旧文本扫描，会在“...”上贴一个带着上一页提示词的生图按钮，
  // 点铅笔看到的也是旧文本，点了还会把图记到这个尚未生成的新页上。待生成状态下整条消息跳过。
  if(Array.isArray(message.swipes)&&message.swipes.length>0&&Number(message.swipe_id)>=message.swipes.length)continue;
  const found=markers(message.mes);
  // 以前这里直接 if(!found.length)continue：title###…### 和 eggroom###…### 跟 image###…### 是互相独立的标记，
  // 一条消息完全可能只带彩蛋聊天室/标题、没有配图标记——那种消息会在这一步就被跳过，下面的
  // qlRenderTitleBadges/qlRenderEggChat 永远轮不到执行，不管后面的兜底重扫重试多少次都没用。
  // 改成：只要带了任意一种标记就往下走到能渲染 title/egg 的位置，真正只影响配图逻辑的提前退出挪到渲染之后。
  const hasTitleOrEgg=/title###|eggroom###/.test(message.mes);
  if(!found.length&&!hasTitleOrEgg)continue;
  const host=document.querySelector('.mes[mesid="'+messageIndex+'"] .mes_text');
  if(!host)continue;
  // 正在编辑的消息跳过（见 isHostBeingEdited），等编辑结束（保存/取消会触发 DOM 变动）再由下一轮扫描补回按钮。
  if(isHostBeingEdited(host))continue;
  // 先把 title###…### 换成标题标签、eggroom###…###~eggend### 换成聊天室卡片，再处理 image###…###——
  // 几套标记互不影响，谁先谁后都行，但都会改变消息里的文本节点结构，放在最前面一次性处理完，
  // 避免影响下面的位置计算。
  qlRenderTitleBadges(host);
  qlRenderEggChat(host,message.mes);
  if(!found.length)continue;
  const logicalBefore=qlCollectLogicalText(host).text;
  const domMarkerCount=(logicalBefore.match(new RegExp(QL_MARKER_SRC,'g'))||[]).length;
  const slotsBefore=qlFindMarkerSlots(host).length;
  const entries=found.map((marker,markerOrdinal)=>{
   const taskKey=makeTriggerId({chatId:context.chatId||'chat',messageId:String(messageIndex)+':'+String(message.swipe_id??0),markerIndex:markerOrdinal});
   return {...marker,taskKey,messageIndex,markerOrdinal,markerKey:messageIndex+':'+markerOrdinal};
  });
  // 先替换 marker；随后从扩展设置中恢复已生成的图片，避免酒馆编辑/保存消息重建正文时丢图。
  const coveredByOthers=qlRenderMarkers(host,entries);
  const stamp=messageStamp(messageIndex);
  // 同一楼层被重新生成（Regenerate）后，DOM 里残留的旧消息图片卡片不属于这条新消息，直接移除。
  if(stamp)host.querySelectorAll('.ql-chat-image').forEach(el=>{if(el.dataset.qlStamp&&el.dataset.qlStamp!==stamp)el.remove();});
  for(const entry of entries){
   // 刷新页面时 chatId 可能比消息 DOM 更晚就绪，taskKey（含 chatId）会在几次扫描间发生变化；
   // 用“第几条消息的第几个标记”这个与 chatId 无关的 markerKey 兜底查找已存在的按钮，避免误判“没有按钮”而重复插入第二个。
   const existingByMarker=host.querySelector('[data-ql-marker="'+CSS.escape(entry.markerKey)+'"]');
   if(existingByMarker&&existingByMarker.dataset.qlTrigger!==entry.taskKey){
    existingByMarker.dataset.qlTrigger=entry.taskKey;existingByMarker.dataset.qlPrompt=entry.prompt;
   }
   // 已存在的按钮若是被重新序列化过的“死按钮”（外观还在、监听已丢），原地重新绑定，位置不变。
   const existingTrigger=existingByMarker||host.querySelector('[data-ql-trigger="'+CSS.escape(entry.taskKey)+'"]');
   if(existingTrigger)bindInlineTrigger(existingTrigger,entry);
   // 自动生图：只对本次刚结束生成的最新一楼生效，且按钮还没点过/没在跑/没出过图才补点一下。
   if(allowAutoDraw&&existingTrigger&&messageIndex===chat.length-1&&existingTrigger.dataset.qlBusy!=='1'&&existingTrigger.dataset.qlDone!=='1'&&existingTrigger.dataset.qlAutoFired!=='1'){
    existingTrigger.dataset.qlAutoFired='1';
    runInlineImageTrigger(existingTrigger,entry).catch(e=>console.warn('[拾帧 Lite] 自动生图失败',e));
   }
   // 同理：已存在但丢了内部状态的“死卡片”不能复用，下面恢复图片时在原位置替换成新卡片。
   const staleCards=[...host.querySelectorAll('.ql-chat-image')].filter(el=>el.dataset.qlTask===entry.taskKey&&!el._qlCandidates);
   // 兼容旧版正文图片记录：旧版 taskKey 可能因 chatId / swipe 标识变化而与当前标记不一致。
   // 仅当该消息中的画面提示词唯一时，才按消息序号、聊天 ID 与原始提示词回收旧记录，避免同提示词的多个标记串图。
   const normalizeMarkerPrompt=value=>String(value||'').trim().replace(/\s+/g,' ');
   if(found.filter(marker=>normalizeMarkerPrompt(marker.prompt)===normalizeMarkerPrompt(entry.prompt)).length===1){
    // 已经是“聊天ID:楼层:swipe:序号”新格式、且属于本楼层其它 swipe 的记录，是别的 swipe 的图，不能抢过来（否则 swipe 切换/重 Roll 时会把旧图载入当前这条）。
    const ownPrefix=String(context.chatId||'chat')+':'+messageIndex+':';
    const legacyRecords=(cfg().records||[]).filter(item=>item&&Number(item.messageIndex)===messageIndex&&(!item.chatId||item.chatId===(context.chatId||''))&&(item.source||'chat')==='chat'&&recordMatchesStamp(item,stamp)&&!String(item.taskKey||'').startsWith(ownPrefix)&&normalizeMarkerPrompt(item.basePrompt||item.prompt)===normalizeMarkerPrompt(entry.prompt));
    if(legacyRecords.some(item=>item.taskKey!==entry.taskKey)){
     for(const record of legacyRecords)record.taskKey=entry.taskKey;
     save();
    }
   }
   let savedRecords=(cfg().records||[]).filter(item=>item&&item.dataUrl&&!item.hiddenInChat&&(item.taskKey===entry.taskKey||String(item.taskKey||'').startsWith(entry.taskKey+':edited:'))&&Number(item.messageIndex)===messageIndex&&(!item.chatId||item.chatId===(context.chatId||''))&&(item.source||'chat')==='chat'&&(recordMatchesStamp(item,stamp)||normalizeMarkerPrompt(item.basePrompt||item.prompt)===normalizeMarkerPrompt(entry.prompt))).sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0));
   // 消息自己带的锚点：就算聊天 ID、楼层号、时间戳都对不上，只要这条消息里记着这张图，就能找回。
   {const linked=qlLinkedRecords(messageIndex,entry.prompt,qlSameOrdinalInMessage(message,entry.markerOrdinal),'chat');if(linked.length){const have=new Set(savedRecords);for(const r of linked)if(!have.has(r))savedRecords.push(r);savedRecords.sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0));}}
   // 提示词完全一致但身份戳对不上（刷新后酒馆给的时间戳格式可能不同）：当作同一条，更新戳，避免整页图片变回按钮。
   if(stamp&&savedRecords.some(item=>item.mesStamp&&item.mesStamp!==stamp)){for(const item of savedRecords)if(item.mesStamp&&item.mesStamp!==stamp)item.mesStamp=stamp;save();}
   // 升级前生成的旧记录没有身份戳：这是第一次在这条消息上看到它们，认领给当前消息，以后同楼层重新生成就不会再串图。
   if(stamp&&savedRecords.some(item=>!item.mesStamp)){for(const item of savedRecords)if(!item.mesStamp)item.mesStamp=stamp;save();}
   if(savedRecords.length){
    const latest=savedRecords[savedRecords.length-1];
    const markerButton=staleCards[0]||existingByMarker||host.querySelector('[data-ql-trigger="'+CSS.escape(entry.taskKey)+'"]');
    for(const record of savedRecords)addMessageImage(host,record.dataUrl,latest.basePrompt||entry.prompt,entry.taskKey,{messageIndex,source:'chat',character:latest.character||context.name||null,chatId:context.chatId||null},markerButton);
    staleCards.forEach(el=>el.remove());
    host.querySelectorAll('[data-ql-trigger="'+CSS.escape(entry.taskKey)+'"],[data-ql-marker="'+CSS.escape(entry.markerKey)+'"]').forEach(button=>button.remove());
    continue;
   }
   staleCards.forEach(el=>el.remove());
   if(existingByMarker||coveredByOthers.has(entry.markerKey))continue;
   if(host.querySelector('[data-ql-trigger="'+CSS.escape(entry.taskKey)+'"]'))continue;
   // 走到这里说明原文里确实找不到这条标记（例如被别的正则整段隐藏了），才退而求其次贴在消息末尾。
   // 测试分支不再把无法定位的按钮追加到正文末尾，避免错位掩盖真实定位问题。
  }
 }
}
let statusbarObserver=null;
const statusbarObservedDocs=new WeakSet();
function parseStatusbarMarker(text){const match=String(text||'').match(/image###([\s\S]*?)###/);return match?.[1]?.trim()||'';}
function statusbarPromptForTarget(target){
 // 声明了 data-ql-stable 的舞台（抽卡页）：只认自己的 data-tag；里面拾帧渲染出的卡片文字（含旧提示词）不能当成新提示词。
 if(target?.hasAttribute?.('data-ql-stable'))return parseStatusbarMarker(target.getAttribute('data-tag'));
 const direct=[
  target?.textContent,
  target?.getAttribute?.('data-tag'),
  ...Array.from(target?.querySelectorAll?.('[data-tag]')||[],el=>el.getAttribute('data-tag'))
 ];
 for(const value of direct){const prompt=parseStatusbarMarker(value);if(prompt)return prompt;}
 let ancestor=target?.parentElement;
 while(ancestor&&!ancestor.matches?.('.mes')){
  const prompt=parseStatusbarMarker(ancestor.getAttribute?.('data-tag'));
  if(prompt)return prompt;
  ancestor=ancestor.parentElement;
 }
 return '';
}
function statusbarTaskKey(target,prompt,doc){
 const message=target.closest('.mes[mesid]')||target.closest('.mes');
 const messageId=message?.getAttribute('mesid')||message?.dataset?.mesid||'no-message-id';
 const scope=message||doc;
 const targets=Array.from(scope.querySelectorAll('[class~="scanning"], [data-qlPrompt]')).filter(el=>statusbarPromptForTarget(el)||el.dataset.qlPrompt);
 // data-ql-stable：外部页面（如抽卡状态栏）声明「只按提示词缓存、不按在消息里的序号区分」，同一条提示词无论出现几次都对上同一张缓存图。
 const ordinal=target.hasAttribute?.('data-ql-stable')?0:Math.max(0,targets.indexOf(target));
 let hash=2166136261;
 for(let i=0;i<prompt.length;i++){hash^=prompt.charCodeAt(i);hash=Math.imul(hash,16777619);}
 return 'statusbar:'+String(getContext()?.chatId||'chat')+':'+messageId+':'+ordinal+':'+(hash>>>0).toString(36);
}
function messageStampOfElement(target){
 const mes=mesElementOf(target);
 return mes?messageStamp(mes.getAttribute('mesid')):'';
}
// 用已保存的图片（重新）渲染状态栏卡片：首次恢复和“丢了监听的死卡片”重建共用这一条路径。
function restoreStatusbarCard(frame,prompt,taskKey,savedRecords){
 const latest=savedRecords[savedRecords.length-1];
 renderStatusbarCard(frame,prompt,latest.dataUrl,taskKey);
 const card=frame.querySelector('.ql-statusbar-card');
 if(card){
  card._qlCandidates=[];
  for(const item of savedRecords){if(!card._qlCandidates.some(candidate=>sameImageSource(candidate.url,item.dataUrl)))card._qlCandidates.push({url:item.dataUrl,at:Number(item.at)||Date.now()});}
  card._qlIndex=card._qlCandidates.length-1;
  card._qlRender?.();
 }
}
// 状态栏卡片被外部重新序列化后外观还在、监听和内部状态（_qlCandidates）已丢；
// 完成后的 frame 已经去掉 scanning 类，不会再被扫描到，所以单独找出这种死卡片，用已保存的图片原地重建。
function repairStaleStatusbarCards(docs){
 for(const doc of docs){
  for(const card of Array.from(doc.querySelectorAll('.ql-statusbar-card'))){
   if(card._qlCandidates)continue;
   const frame=card.parentElement;
   const taskKey=card.dataset.qlTask||'';
   if(!frame||!taskKey){card.remove();continue;}
   const prompt=frame.dataset.qlPrompt||card._qlPrompt||'';
   const stamp=messageStampOfElement(frame);
   const saved=(cfg().records||[]).filter(item=>item&&item.dataUrl&&item.taskKey===taskKey&&(item.source||'chat')==='statusbar'&&recordMatchesStamp(item,stamp)).sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0));
   card.remove();
   frame.dataset.qlBusy='0';
   if(saved.length)restoreStatusbarCard(frame,prompt,taskKey,saved);
  }
 }
}
function renderStatusbarCard(frame,prompt,url,taskKey){
 let card=frame.querySelector('.ql-statusbar-card');
 if(!card||card.dataset.qlTask!==taskKey){
  frame.querySelectorAll('.ql-statusbar-card,.ql-statusbar-error,.ql-statusbar-loading').forEach(el=>el.remove());
  if(getComputedStyle(frame).position==='static')frame.style.position='relative';
  card=document.createElement('div');card.className='ql-statusbar-card';card.dataset.qlTask=taskKey;
  card.style.cssText='position:absolute;inset:0;width:100%;height:100%;overflow:hidden;background:#000;z-index:6;';
  applyChatTheme(card);
  const img=document.createElement('img');img.alt='拾帧状态栏画面';img.loading='eager';img.style.cssText='display:block;width:100%;height:100%;object-fit:contain;';
  card._qlPrompt=prompt;card._qlCandidates=[];card._qlIndex=0;
  const controls=document.createElement('div');controls.className='ql-statusbar-controls';
  controls.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:2147483000;display:block;visibility:hidden;opacity:0;pointer-events:none;background:transparent;border:0;padding:0;box-sizing:border-box;touch-action:manipulation;transition:opacity .22s ease;';
  const prev=document.createElement('button');prev.type='button';prev.className='ql-statusbar-arrow';prev.style.cssText='position:absolute;left:8%;top:50%;transform:translate(-50%,-50%);display:flex!important;align-items:center;justify-content:center;width:38px;height:38px;min-width:38px;min-height:38px;padding:0;border:1px solid rgba(255,255,255,.52);border-radius:50%;background:rgba(255,255,255,.34);color:#fff;box-shadow:0 1px 5px rgba(0,0,0,.10);pointer-events:auto;touch-action:manipulation;';prev.setAttribute('aria-label','上一张');prev.title='上一张';prev.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
  const count=document.createElement('span');count.className='ql-statusbar-count';count.setAttribute('aria-live','polite');count.setAttribute('aria-label','当前图片序号');count.style.cssText='position:absolute;left:50%;bottom:10px;transform:translateX(-50%);display:inline-flex;align-items:center;justify-content:center;min-width:48px;padding:5px 10px;border:1px solid rgba(255,255,255,.5);border-radius:999px;background:rgba(20,16,22,.48);color:#fff;font-size:12px;line-height:1;pointer-events:none;backdrop-filter:blur(5px);';count.textContent='1 / 1';
  const next=document.createElement('button');next.type='button';next.className='ql-statusbar-arrow';next.style.cssText='position:absolute;right:8%;top:50%;transform:translate(50%,-50%);display:flex!important;align-items:center;justify-content:center;width:38px;height:38px;min-width:38px;min-height:38px;padding:0;border:1px solid rgba(255,255,255,.52);border-radius:50%;background:rgba(255,255,255,.34);color:#fff;box-shadow:0 1px 5px rgba(0,0,0,.10);pointer-events:auto;touch-action:manipulation;';next.setAttribute('aria-label','下一张');next.title='下一张';next.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';const favorite=document.createElement('button');favorite.type='button';favorite.className='menu_button ql-chat-image-favorite ql-statusbar-action ql-statusbar-favorite';favorite.setAttribute('aria-label','收藏到角色相册');favorite.title='收藏到角色相册';favorite.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg>';
  const edit=document.createElement('button');edit.type='button';edit.className='menu_button ql-statusbar-action ql-statusbar-edit';edit.setAttribute('aria-label','修改 tag');edit.title='修改 tag';edit.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16.5V20h3.5L19 8.5 15.5 5 4 16.5Z"/><path d="m13.8 6.7 3.5 3.5"/></svg>';
  const remove=document.createElement('button');remove.type='button';remove.className='menu_button ql-chat-image-remove ql-statusbar-action ql-statusbar-delete';remove.setAttribute('aria-label','删除当前状态栏图片');remove.title='删除当前状态栏图片';remove.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6m-8-10 1 14h10l1-14M9 7V4h6v3"/></svg>';
  let controlsHideTimer=null;
  const showControlsBriefly=()=>{
   controls.style.setProperty('opacity','1','important');
   controls.style.setProperty('visibility','visible','important');
   controls.style.setProperty('pointer-events','auto','important');
   actionBar.style.setProperty('display','flex','important');actionBar.style.setProperty('visibility','visible','important');actionBar.style.setProperty('opacity','1','important');actionBar.style.setProperty('pointer-events','auto','important');
   if(controlsHideTimer)clearTimeout(controlsHideTimer);
   controlsHideTimer=setTimeout(()=>{if(tagDialog?.open)return;
    controls.style.setProperty('opacity','0','important');
    controls.style.setProperty('pointer-events','none','important');
    controls.style.setProperty('visibility','hidden','important');
   },5000);
  };
  const hideControls=()=>{
   if(controlsHideTimer)clearTimeout(controlsHideTimer);
   controls.style.setProperty('opacity','0','important');
   controls.style.setProperty('pointer-events','none','important');
   controls.style.setProperty('visibility','hidden','important');
  };
  const matchingStatusRecords=url=>{const all=(cfg().records||[]).filter(item=>item&&sameImageSource(item.dataUrl,url));const strict=all.filter(item=>item.taskKey===taskKey&&(item.source||'chat')==='statusbar');return strict.length?strict:all;}; // 找不到同格子的记录时，按图片本身找，避免重复收藏/取消收藏反复新建缓存
  const updateStatusActions=()=>{const current=card._qlCandidates[card._qlIndex];const records=current?.url?matchingStatusRecords(current.url):[];const saved=records.some(item=>item.albumCharacterName);favorite.classList.toggle('is-favorite',saved);favorite.title=saved?'取消收藏':'收藏到角色相册';favorite.setAttribute('aria-label',favorite.title);const star=favorite.querySelector('svg path');if(star){star.style.fill=saved?'currentColor':'none';star.style.stroke='currentColor';}remove.disabled=!current?.url;favorite.disabled=!current?.url;};
  const updateControls=()=>{const total=card._qlCandidates.length;count.textContent=total?String(card._qlIndex+1)+' / '+total:'0 / 0';prev.disabled=total<2;next.disabled=total<2;updateStatusActions();};
  card._qlRender=()=>{if(card._qlCandidates.length)img.src=card._qlCandidates[card._qlIndex].url;else img.removeAttribute('src');updateControls();};
  card._qlAddCandidate=url=>{if(!card._qlCandidates.some(item=>item.url===url)){card._qlCandidates.push({url,at:Date.now()});}card._qlIndex=card._qlCandidates.length-1;card._qlRender();};
  const moveCandidate=delta=>{const total=card._qlCandidates.length;if(total<2)return;card._qlIndex=(card._qlIndex+delta+total)%total;card._qlRender();showControlsBriefly();};
  prev.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();moveCandidate(-1);});
  next.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();moveCandidate(1);});
  for(const control of [prev,next]){control.addEventListener('touchstart',e=>e.stopPropagation(),{passive:true});control.addEventListener('touchend',e=>e.stopPropagation(),{passive:true});}
  const actionBar=document.createElement('div');actionBar.className='ql-statusbar-action-bar';actionBar.style.cssText='position:absolute!important;top:7px!important;right:7px!important;left:auto!important;bottom:auto!important;transform:none!important;display:flex!important;align-items:center!important;justify-content:center!important;gap:5px!important;width:max-content!important;max-width:96%!important;z-index:2147483647!important;pointer-events:auto!important;';
  const zoom=document.createElement('button');zoom.type='button';zoom.className='menu_button ql-statusbar-action ql-statusbar-zoom';zoom.setAttribute('aria-label','放大查看');zoom.title='放大查看';
  zoom.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5M8.2 10.5h4.6M10.5 8.2v4.6"/></svg>';
  zoom.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const cur=card._qlCandidates?.[card._qlIndex];const src=cur?.url||img.currentSrc||img.src;if(src)openViewfinderImage(src);});
  for(const button of [zoom,edit,favorite,remove]){button.style.cssText+=';position:static!important;top:auto!important;right:auto!important;left:auto!important;bottom:auto!important;display:flex!important;visibility:visible!important;opacity:1!important;pointer-events:auto!important;flex:0 0 27px!important;width:27px!important;height:27px!important;min-width:27px!important;min-height:27px!important;padding:5px!important;border:1px solid rgba(255,255,255,.72)!important;border-radius:8px!important;background:rgba(20,16,22,.68)!important;color:#fff!important;touch-action:manipulation!important;';}
  actionBar.append(zoom,edit,favorite,remove);controls.append(prev,count,next,actionBar);
  // 与相册三个点菜单一致：弹窗放在主文档根节点，再同步拾帧主题变量。
  const doc=document;
  const tagDialog=doc.createElement('dialog');tagDialog.className='ql-statusbar-tag-dialog';tagDialog.style.cssText='position:fixed;inset:0;margin:auto;width:min(460px,calc(100vw - 28px));max-width:calc(100vw - 28px);max-height:min(84dvh,720px);overflow:auto;box-sizing:border-box;padding:0;';
  const dialogShell=doc.createElement('div');dialogShell.className='ql-statusbar-tag-shell';
  const dialogHeader=doc.createElement('div');dialogHeader.className='ql-statusbar-tag-header';
  const dialogTitle=doc.createElement('div');dialogTitle.className='ql-statusbar-tag-title';dialogTitle.innerHTML='<span class="ql-statusbar-tag-title-mark" aria-hidden="true">✦</span><span>修改 Tag</span>';
  const dialogClose=doc.createElement('button');dialogClose.type='button';dialogClose.className='ql-statusbar-tag-close';dialogClose.setAttribute('aria-label','关闭');dialogClose.textContent='×';dialogHeader.append(dialogTitle,dialogClose);dialogShell.append(dialogHeader);
  const tagPresetLabel=doc.createElement('label');tagPresetLabel.textContent='画师串 + Vibe';tagPresetLabel.style.cssText='display:block;font-size:13px;margin-bottom:10px;';
  const tagPreset=doc.createElement('select');tagPreset.className='ql-statusbar-temp-preset';tagPreset.style.cssText='display:block;width:100%;margin-top:6px;padding:10px;border:1px solid var(--ql-border,#ccc);border-radius:10px;background:var(--ql-field,#fff);color:inherit;';
  tagPresetLabel.append(tagPreset);
  const tagSizeLabel=doc.createElement('label');tagSizeLabel.textContent='本次重 Roll 尺寸';tagSizeLabel.style.cssText='display:block;font-size:13px;margin-bottom:10px;';
  const tagSize=doc.createElement('select');tagSize.className='ql-statusbar-temp-size';tagSize.style.cssText='display:block;width:100%;margin-top:6px;padding:10px;border:1px solid var(--ql-border,#ccc);border-radius:10px;background:var(--ql-field,#fff);color:inherit;';
  tagSize.innerHTML='<option value="">跟随取景区当前尺寸</option><option value="832x1216">竖版 · 832 × 1216</option><option value="768x1344">长竖版 · 768 × 1344</option><option value="1024x1024">正方形 · 1024 × 1024</option><option value="1216x832">横版 · 1216 × 832</option><option value="1344x768">宽横版 · 1344 × 768</option>';
  tagSizeLabel.append(tagSize);
  const tagTextarea=doc.createElement('textarea');tagTextarea.className='ql-statusbar-tag-input';tagTextarea.rows=4;tagTextarea.setAttribute('aria-label','画面提示词');tagTextarea.style.cssText='display:block;box-sizing:border-box;width:100%;resize:vertical;padding:10px;border:1px solid var(--ql-border,#ccc);border-radius:10px;background:var(--ql-field,#fff);color:inherit;font:inherit;line-height:1.5;margin:4px 0 12px;';
  const tagActions=doc.createElement('div');tagActions.style.cssText='display:flex;justify-content:flex-end;gap:8px;';
  const tagCancel=doc.createElement('button');tagCancel.type='button';tagCancel.className='menu_button';tagCancel.textContent='取消';
  const tagSave=doc.createElement('button');tagSave.type='button';tagSave.className='menu_button';tagSave.textContent='保存';
  tagActions.className='ql-statusbar-tag-actions';tagActions.style.cssText='display:flex;flex-direction:row;align-items:stretch;gap:10px;padding-top:13px;border-top:1px solid var(--ql-border);';tagCancel.className='menu_button ql-statusbar-tag-cancel';tagSave.className='menu_button ql-statusbar-tag-save';tagActions.append(tagCancel,tagSave);dialogShell.append(tagPresetLabel,tagSizeLabel,tagTextarea,tagActions);tagDialog.append(dialogShell);
  const fillStatusbarTagDialog=()=>{const c=cfg();tagPreset.innerHTML='<option value="">跟随角色/全局默认</option><option value="viewfinder">跟随取景区当前配置</option>'+ (c.combinations||[]).map((combo,i)=>'<option value="'+i+'">'+esc(combo?.name||('组合 '+(i+1)))+'</option>').join('');tagPreset.value=String(card.dataset.qlTempCombo??'');if(![...tagPreset.options].some(o=>o.value===tagPreset.value))tagPreset.value='';tagSize.value=String(card.dataset.qlTempSize??'');tagTextarea.value=String(card._qlPrompt||prompt||'');};
  const closeTagDialog=()=>{try{if(tagDialog.open)tagDialog.close();else tagDialog.removeAttribute('open');}catch{tagDialog.removeAttribute('open');}tagDialog.remove();hideControls();};
  dialogClose.addEventListener('click',closeTagDialog);
  edit.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();fillStatusbarTagDialog();if(!tagDialog.isConnected)document.documentElement.append(tagDialog);qlSyncPopupTheme(tagDialog);try{if(typeof tagDialog.showModal==='function'&&!tagDialog.open)tagDialog.showModal();else tagDialog.setAttribute('open','');}catch{tagDialog.setAttribute('open','');}if(controlsHideTimer)clearTimeout(controlsHideTimer);});
  tagCancel.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();closeTagDialog();});
  tagSave.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const updated=tagTextarea.value.trim();if(!updated){tagTextarea.focus();return;}card._qlPrompt=updated;card.dataset.qlTempCombo=tagPreset.value;card.dataset.qlTempSize=tagSize.value;const current=card._qlCandidates[card._qlIndex];const records=current?.url?matchingStatusRecords(current.url):[];const c=cfg(),choice=String(tagPreset.value||'');let resolved;if(choice==='viewfinder')resolved=qlResolveWithNames(updated,getContext(),t=>resolveActiveGeneration(t));else if(/^\d+$/.test(choice)&&c.combinations[Number(choice)])resolved=qlResolveWithNames(updated,getContext(),t=>resolveCombinationGeneration(t,Number(choice),c));else resolved=resolveChatImageGeneration(updated,getContext());for(const record of records){record.basePrompt=updated;record.prompt=resolved.prompt;record.negative=resolved.negative||record.negative;record.updatedAt=Date.now();record.statusbarTempCombo=tagPreset.value;record.statusbarTempSize=tagSize.value;}if(records.length){save();history();}closeTagDialog();status('状态栏临时 tag 已保存，仅用于当前图片后续重 Roll。');});
  tagDialog.addEventListener('click',e=>{if(e.target===tagDialog)closeTagDialog();});
  tagDialog.addEventListener('cancel',e=>{e.preventDefault();closeTagDialog();});
  
  favorite.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const current=card._qlCandidates[card._qlIndex];if(!current?.url)return;let records=matchingStatusRecords(current.url);if(!records.length){storeChatRecord(current.url,card._qlPrompt||prompt,taskKey,{source:'statusbar',mesStamp:messageStampOfElement(frame),...qlStatusbarLinkMeta(frame,prompt)});records=matchingStatusRecords(current.url);}if(!records.length){status('没有找到这张状态栏图片的缓存记录。');return;}if(records.some(item=>item.albumCharacterName)){for(const item of records){delete item.albumCharacterName;delete item.albumCharacterKey;delete item.promptEntryId;delete item.sourcePromptEntryId;delete item.sourcePromptEntryAppliedAt;item.collection='cache';}save();history();status('已取消收藏，图片已回到底片缓存。');}else{const character=currentCharacter();const name=String(character.name||getContext()?.name2||'当前角色').trim();for(const item of records){item.albumCharacterName=name;item.albumCharacterKey=character.id||'';item.collection='character-album';delete item.promptEntryId;delete item.sourcePromptEntryId;delete item.sourcePromptEntryAppliedAt;}save();history();status('已收藏到「'+name+'」角色相册。');}updateStatusActions();});
  remove.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const current=card._qlCandidates[card._qlIndex];if(!current?.url)return;const records=cfg().records||[];const before=records.length;cfg().records=records.filter(item=>!(item&&item.taskKey===taskKey&&sameImageSource(item.dataUrl,current.url)&&(item.source||'chat')==='statusbar'));card._qlCandidates.splice(card._qlIndex,1);if(card._qlIndex>=card._qlCandidates.length)card._qlIndex=card._qlCandidates.length-1;save();history();card._qlRender();status(before===cfg().records.length?'已从当前状态栏轮播中移除图片。':'已删除当前状态栏图片及其缓存记录。');});
  controls.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();});
  controls.addEventListener('click',e=>e.stopPropagation());
  const reroll=async()=>{if(card.dataset.busy==='1'||(Date.now()-(Number(card.dataset.lastRerollAt)||0))<900)return;card.dataset.lastRerollAt=Date.now();if(card._qlPrompt&&!(qlBodyMangaV5Active()&&qlLooksLikeMangaV5Prompt(card._qlPrompt))&&!await qlGuardMissingNames(card._qlPrompt,getContext()))return;status('正在重新生成状态栏图片……');try{if(typeof navigator!=='undefined'&&typeof navigator.vibrate==='function')navigator.vibrate([28,42,28]);}catch{}const manualKey=taskKey+':manual:'+Date.now();const candidate=triggerRegistry.begin(manualKey,{prompt:card._qlPrompt,source:'statusbar-reroll'});if(!candidate.accepted)return;triggerRegistry.markRunning(manualKey);card.dataset.busy='1';try{syncViewfinderSizeToConfig();const c=cfg(),old={width:c.naiWidth,height:c.naiHeight,size:c.size};try{const choice=String(card.dataset.qlTempCombo??'');let generation;if(choice==='viewfinder')generation=qlResolveWithNames(card._qlPrompt,getContext(),t=>resolveActiveGeneration(t));else if(/^\d+$/.test(choice)&&c.combinations[Number(choice)])generation=qlResolveWithNames(card._qlPrompt,getContext(),t=>resolveCombinationGeneration(t,Number(choice),c));else generation=resolveChatImageGeneration(card._qlPrompt,getContext(),'statusbar');const dims=String(card.dataset.qlTempSize||'').split('x').map(Number);if(dims.length===2&&dims.every(n=>Number.isFinite(n)&&n>0)){if(c.provider==='novelai'||c.provider==='novelai-thirdparty'){c.naiWidth=dims[0];c.naiHeight=dims[1];}else c.size=card.dataset.qlTempSize;}const tempDims2=dims.length===2&&dims.every(n=>Number.isFinite(n)&&n>0);const fresh=await requestImage(generation.prompt,generation.negative,generation.vibe,generation.naiPromptData||null,null,tempDims2?'':(generation.sizeOverride||''));card._qlAddCandidate(fresh);storeChatRecord(fresh,card._qlPrompt,taskKey,{source:'statusbar',mesStamp:messageStampOfElement(frame),...qlStatusbarLinkMeta(frame,prompt)},generation);card._qlRender?.();}finally{c.naiWidth=old.width;c.naiHeight=old.height;c.size=old.size;save();}triggerRegistry.markSucceeded(manualKey,manualKey+':candidate:'+Date.now());}catch(e){triggerRegistry.markFailed(manualKey,e?.message||String(e));qlAlert('拾帧生成失败：'+(e?.message||String(e)));}finally{card.dataset.busy='0';}};
  img.style.touchAction='manipulation';
  // 手机浏览器的 pointerup 与 touchend 可能在同一次点击中都触发，混用会把单击误判成双击。
  // 触屏只使用 touchend；鼠标/触控笔使用 dblclick。监听放在覆盖层 card 上，避免图片元素被酒馆重绘替换后失效。
  let touchStartX=0,touchStartY=0;
  card.addEventListener('touchstart',e=>{
   if(e.target?.closest?.('.ql-statusbar-controls')||e.changedTouches?.length!==1)return;
   touchStartX=e.changedTouches[0].clientX;touchStartY=e.changedTouches[0].clientY;
  },{passive:true});
  // 横向滑动：切换候选图；其余的轻点交给统一的双击识别。
  card.addEventListener('touchend',e=>{
   if(e.target?.closest?.('.ql-statusbar-controls'))return;
   if(e.changedTouches?.length!==1)return;
   const touch=e.changedTouches[0],dx=touch.clientX-touchStartX,dy=touch.clientY-touchStartY;
   if(Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy)*1.25){
    const total=card._qlCandidates.length;
    if(total>1)moveCandidate(dx<0?1:-1);
    else showControlsBriefly();
   }
  },{passive:true});
  qlBindDoubleTap(card,{onDouble:()=>reroll(),onSingle:()=>showControlsBriefly(),ignore:e=>!!e.target?.closest?.('.ql-statusbar-controls')});
  card.addEventListener('click',e=>{
   if(e.detail>1||e.target?.closest?.('.ql-statusbar-controls'))return;
   // 触屏设备的 touchend 后也会合成 click；不能在第一次轻触时立刻盖上控制层，
   // 否则第二次轻触会落在控制按钮上，被排除在双击重 Roll 之外。
   if('ontouchstart' in window)return;
   showControlsBriefly();
  });
  card.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();reroll();});
  img.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();reroll();});
  img.addEventListener('contextmenu',e=>{e.preventDefault();saveCleanImage(img.src,'shizhen-'+Date.now());});
  card.append(img,controls);frame.append(card);

 }
 if(!card._qlCandidates.some(item=>item.url===url)){card._qlCandidates.push({url,at:Date.now()});card._qlIndex=card._qlCandidates.length-1;}
 card._qlRender?.();
 frame.classList.remove('scanning');frame.dataset.qlDone='1';
}
function statusbarError(frame,prompt,taskKey,error){
 const existing=frame.querySelector('.ql-statusbar-error');if(existing)existing.remove();
 qlAlert('拾帧生成失败：'+(error?.message||String(error)));
}
// 收集主文档和所有（含嵌套的）可访问 iframe 文档；跨域/沙盒不可访问的会在控制台提示一次。
let qlInaccessibleNoted=0;
function collectStatusbarDocs(root=document,depth=0,out=[]){
 if(!out.includes(root))out.push(root);
 if(depth>3)return out;
 let blocked=0;
 root.querySelectorAll('iframe').forEach(iframe=>{
  let inner=null;try{inner=iframe.contentDocument;}catch{}
  if(inner)collectStatusbarDocs(inner,depth+1,out);else blocked++;
 });
 if(blocked&&blocked!==qlInaccessibleNoted){qlInaccessibleNoted=blocked;console.warn('[拾帧 Lite] 有 '+blocked+' 个 iframe 无法访问（可能是跨域或沙盒限制），其中的状态栏无法识别。');}
 return out;
}
// 比 collectStatusbarDocs 更彻底一层：不仅穿透 iframe，还穿透 Shadow DOM（某些前端美化/框架会把消息
// 内容包进 open shadow root 里做样式隔离，document.querySelectorAll 和普通的 iframe 穿透都看不到
// shadow root 里面的内容——这种情况下用 collectStatusbarDocs 得到的 document 列表去 querySelectorAll
// 一个 shadow root 里的元素，结果恒为空，但元素其实是真实存在、肉眼也看得见的）。返回值里混了
// Document/ShadowRoot 两种 root，调用方对它们统一用 .querySelectorAll(selector) 即可。
function qlDeepRoots(root=document,depth=0,out=[],blockedCounter={iframe:0,shadow:0}){
 if(out.includes(root))return out;
 out.push(root);
 if(depth>4)return out;
 try{
  root.querySelectorAll('iframe').forEach(frame=>{
   let inner=null;try{inner=frame.contentDocument;}catch{}
   if(inner)qlDeepRoots(inner,depth+1,out,blockedCounter);else blockedCounter.iframe++;
  });
 }catch{}
 try{
  root.querySelectorAll('*').forEach(el=>{
   // el.shadowRoot 只能拿到 open 模式的 shadow root；closed 模式没有公开 API 能读到内容，
   // 遇到那种情况这里也无能为力，只能靠诊断弹窗里的说明提醒她换别的办法排查。
   if(el.shadowRoot)qlDeepRoots(el.shadowRoot,depth+1,out,blockedCounter);
  });
 }catch{}
 return out;
}
function qlDeepQueryAll(selector){return qlDeepRoots().flatMap(root=>{try{return Array.from(root.querySelectorAll(selector));}catch{return [];}});}
// 状态栏出现待生成的 image### 后，不再自动提交，而是在原处放一个“定格此刻”，点了才生图（和正文一致）。
function ensureStatusbarTrigger(frame,prompt){
 const existing=frame.querySelector(':scope > .ql-statusbar-trigger');
 if(existing&&existing._qlBound)return;
 if(existing)existing.remove();
 const doc=frame.ownerDocument||document;
 const button=doc.createElement('button');
 button.type='button';button.className='menu_button ql-statusbar-trigger';button.textContent='定格此刻';button.title='点击生成状态栏图片';
 button.style.cssText='position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:8;padding:10px 24px;border-radius:24px;background:rgba(255,255,255,.2);color:#fff;border:1px solid rgba(255,255,255,.4);font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;line-height:1.4;';
 button._qlBound=true;
 button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();frame.dataset.qlArmed='1';button.remove();processStatusbarFrames().catch(e=>console.warn('[拾帧 Lite] 状态栏触发失败',e));});
 if(getComputedStyle(frame).position==='static')frame.style.position='relative';
 frame.append(button);
}
async function processStatusbarFrames(){
  if(cfg().enabled===false)return;
 const docs=collectStatusbarDocs();
 repairStaleStatusbarCards(docs);
 const frames=docs.flatMap(doc=>Array.from(doc.querySelectorAll('[class~="scanning"]')).filter(frame=>{
  const prompt=statusbarPromptForTarget(frame);
  if(!prompt)return false;
  return !Array.from(frame.querySelectorAll('[class~="scanning"]')).some(child=>statusbarPromptForTarget(child)===prompt);
 }));
 for(const frame of frames){
  const prompt=statusbarPromptForTarget(frame);
  if(!prompt)continue;
  if(frame.dataset.qlPrompt!==prompt){
   frame.dataset.qlPrompt=prompt;
   frame.dataset.qlDone='';frame.dataset.qlFailedPrompt='';frame.dataset.qlArmed='';
   frame.querySelectorAll('.ql-statusbar-card,.ql-statusbar-error,.ql-statusbar-loading,.ql-statusbar-trigger').forEach(el=>el.remove());
  }
  if(frame.dataset.qlBusy==='1'||frame.dataset.qlDone==='1')continue;
  // 上一次对同一条提示词生成失败：不自动重试（以前失败会触发 DOM 变动、再次触发扫描，形成无限重试 + 无限弹窗）。重新渲染状态栏会得到新的元素，届时会再试一次。
  if(frame.dataset.qlFailedPrompt===prompt)continue;
  frame.dataset.qlBusy='1';
  const taskKey=statusbarTaskKey(frame,prompt,frame.ownerDocument||document);
  // 恢复已缓存的状态栏图片：DOM 重绘/重新打开消息时不应自动重新请求 NAI。
  // 状态栏在 iframe 里时 frame.closest('.mes') 找不到楼层，taskKey 里的楼层号会变成 no-message-id，
  // 不同楼层、重新生成后的同楼层只要提示词一样就会共用同一个 key；这里再用消息身份戳把它们隔开。
  const stamp=messageStampOfElement(frame);
  let savedStatusbar=(cfg().records||[])
   .filter(item=>item&&item.dataUrl&&item.taskKey===taskKey&&(item.source||'chat')==='statusbar'&&recordMatchesStamp(item,stamp))
   .sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0));
  // 消息锚点：状态栏多张图、楼层号/key 对不上时，用消息里记的 uid 找回。
  {const lm=qlStatusbarLinkMeta(frame,prompt);if(Number.isInteger(lm.messageIndex)){const linked=qlLinkedRecords(lm.messageIndex,prompt,lm.linkOrdinal,'statusbar');if(linked.length){const have=new Set(savedStatusbar);for(const r of linked)if(!have.has(r))savedStatusbar.push(r);savedStatusbar.sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0));}}}
  if(stamp&&savedStatusbar.some(item=>!item.mesStamp)){for(const item of savedStatusbar)if(!item.mesStamp)item.mesStamp=stamp;save();}
  if(savedStatusbar.length){
   restoreStatusbarCard(frame,prompt,taskKey,savedStatusbar);
   frame.dataset.qlBusy='0';
   continue;
  }
  // 没有缓存图：等用户点“定格此刻”再生图。
  // data-ql-autoarm：由页面自己的按钮（如抽卡）决定什么时候出图，不再多点一次「定格此刻」。
  if(frame.dataset.qlArmed!=='1'&&frame.hasAttribute('data-ql-autoarm'))frame.dataset.qlArmed='1';
  if(frame.dataset.qlArmed!=='1'){ensureStatusbarTrigger(frame,prompt);frame.dataset.qlBusy='0';continue;}
  if(!(qlBodyMangaV5Active()&&qlLooksLikeMangaV5Prompt(prompt))&&!await qlGuardMissingNames(prompt,getContext())){frame.dataset.qlArmed='0';frame.dataset.qlBusy='0';continue;}
  const accepted=triggerRegistry.begin(taskKey,{prompt,source:'statusbar'});
  if(!accepted.accepted){frame.dataset.qlBusy='0';continue;}
  triggerRegistry.markRunning(taskKey);
  const loading=(frame.ownerDocument||document).createElement('div');
  loading.className='ql-statusbar-loading';
  loading.textContent='拾帧：正在生成画面…';
  loading.style.cssText='position:absolute;inset:0;z-index:7;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.72);color:#fff;font-size:13px;';
  if(getComputedStyle(frame).position==='static')frame.style.position='relative';
  frame.append(loading);
  try{
   const generation=resolveChatImageGeneration(prompt,getContext(),'statusbar');const url=await requestImage(generation.prompt,generation.negative,generation.vibe,generation.naiPromptData||null,null,generation.sizeOverride||'');
   loading.remove();
   renderStatusbarCard(frame,prompt,url,taskKey);
   storeChatRecord(url,prompt,taskKey,{source:'statusbar',mesStamp:messageStampOfElement(frame),...qlStatusbarLinkMeta(frame,prompt)},generation);
   triggerRegistry.markSucceeded(taskKey,taskKey+':candidate:'+Date.now());
  }catch(e){
   triggerRegistry.markFailed(taskKey,e?.message||String(e));
   frame.dataset.qlArmed='';
   loading.remove();
   statusbarError(frame,prompt,taskKey,e);
  }finally{frame.dataset.qlBusy='0';}
 }
}
// ===== 小手机照片：世界书把"发图片"渲染成 ╒═════描述╘═════ 占位符，正则再转成
// <div class="simple-text-container ql-phone-photo"><p>描述</p></div> 这段纯文本卡片，默认只是文字占位。
// 这里把它接到拾帧生图：找没处理过的 .ql-phone-photo，有缓存图就用 addMessageImage 原地插卡（复用正文那套
// 换图/重Roll/收藏），没有就放一个"点击生成图片"按钮——按她的要求，点一下才出图，不自动生成（一条消息可能
// 好几张照片，自动全出容易白白烧生成次数，消息被编辑/重roll 也可能对不上）。
function phonePhotoTaskKey(mes,target,prompt){
 const messageId=mes?.getAttribute('mesid')||'no-message-id';
 const scope=mes||document;
 const targets=Array.from(scope.querySelectorAll('.ql-phone-photo'));
 const ordinal=Math.max(0,targets.indexOf(target));
 let hash=2166136261;for(let i=0;i<prompt.length;i++){hash^=prompt.charCodeAt(i);hash=Math.imul(hash,16777619);}
 return 'phone:'+String(getContext()?.chatId||'chat')+':'+messageId+':'+ordinal+':'+(hash>>>0).toString(36);
}
// 手机上没法开控制台看报错，给一个肉眼可见的诊断弹窗：扫一遍当前页面上的 .ql-phone-photo 占位符，
// 报告每一个有没有被拾帧的选择器找到、有没有按钮、按钮绑没绑、是不是被隐藏/不可见，方便远程排查
// “按钮完全不出现”这类问题，不用再靠反复口述症状来回猜。
// 扫了 iframe、扫了 open shadow DOM 都是 0，但卡片肉眼确实可见（连改背景色都验证过了）——
// 不再靠"猜它藏在哪棵树里"，直接利用浏览器事件会一路冒泡到最外层 document 这件事：不管那张卡片
// 实际是在普通 DOM、iframe 挡不住冒泡的同文档 shadow DOM，还是 closed shadow DOM 里，只要不是在
// 另一个独立的 iframe 文档里，点击事件最终都会冒泡到这里；用 event.composedPath() 而不是
// event.target 往上走，是因为 composedPath 能看到 open shadow 内部的真实节点（target 在跨 shadow
// 边界时会被“再定位”成外层宿主元素，看不出里面到底是什么）。如果点了卡片这个监听器完全没反应
// （弹窗没出现、最后超时），那几乎可以确定卡片是在一个独立的 iframe 文档里，事件压根不会冒泡出来。
// 定位模式已经证实：卡片真实的 class 是 custom-simple-text-container / custom-ql-phone-photo，
// 不是正则06本身产出的原始 class——大概率是另一条正则在06号之后，把 class 名字整体替换成
// custom- 前缀版本。酒馆的全局正则脚本存在 extension_settings.regex 里，角色卡自带的正则存在
// 角色卡数据里；不用她手动一条条翻/导出，直接在这把两处都读出来，找 findRegex/replaceString 里
// 带"custom-"字样的脚本。
// 75 条正则翻完都没有"custom-"字样——说明是某个脚本直接在操作 DOM 的 classList，不是正则字符串替换。
// 继续读源码猜已经没有性价比了：改成监控模式，暂时"包一层"classList.add/remove/toggle/replace 和
// className 的赋值，只要有谁往 ql-phone-photo / simple-text-container / custom- 这几个关键词相关的
// class 动手，就记下调用栈（谁、在哪一行改的）——不需要开发者工具，调用栈本身就是字符串，能直接弹
// 窗给她看。60 秒后自动恢复成浏览器原生实现，不会一直这样包着跑。
let qlClassWatchArmed=false,qlClassWatchLog=[],qlClassWatchRestore=null;
function qlArmClassWatch(){
 if(qlClassWatchArmed){status('改名监控已经在跑了，不用重复开启。');return;}
 qlClassWatchArmed=true;qlClassWatchLog=[];
 status('改名监控已开启（60 秒）：现在去让那条照片消息重新渲染一次（点小铅笔编辑/取消，或者等它正常生成一条新的），然后点"查看改名监控结果"。');
 const interesting=args=>args.some(a=>typeof a==='string'&&/ql-phone-photo|simple-text-container|custom-/.test(a));
 const record=(kind,target,args)=>{
  if(qlClassWatchLog.length>=30)return;
  let before='';try{before=target.className;}catch{}
  let tag='';try{tag=target.tagName?.toLowerCase()||'';}catch{}
  qlClassWatchLog.push({kind,args:args.map(String),before,tag,stack:(new Error().stack||'(没有调用栈信息)').split('\n').slice(1,9).join('\n')});
 };
 const div=document.createElement('div');
 const clsProto=Object.getPrototypeOf(div.classList);
 const origAdd=clsProto.add,origRemove=clsProto.remove,origToggle=clsProto.toggle,origReplace=clsProto.replace;
 const origClassNameDesc=Object.getOwnPropertyDescriptor(Element.prototype,'className');
 clsProto.add=function(...args){if(interesting(args))record('classList.add',this,args);return origAdd.apply(this,args);};
 clsProto.remove=function(...args){if(interesting(args))record('classList.remove',this,args);return origRemove.apply(this,args);};
 clsProto.toggle=function(...args){if(interesting(args))record('classList.toggle',this,args);return origToggle.apply(this,args);};
 if(origReplace)clsProto.replace=function(...args){if(interesting(args))record('classList.replace',this,args);return origReplace.apply(this,args);};
 if(origClassNameDesc?.set){
  Object.defineProperty(Element.prototype,'className',{configurable:true,enumerable:origClassNameDesc.enumerable,get:origClassNameDesc.get,set(value){if(typeof value==='string'&&/ql-phone-photo|simple-text-container|custom-/.test(value))record('className=',this,[value]);return origClassNameDesc.set.call(this,value);}});
 }
 // classList 系列监控了好几轮刷新都抓不到东西——说明“改名”根本不是先插入原名再用 JS 改一遍，
 // 而是插入的那一整段 HTML 字符串，从一开始拼出来就已经是 custom- 前缀了（走的是
 // innerHTML/insertAdjacentHTML 这类一次性灌入一大段 HTML 的路径，浏览器的 HTML 解析器直接按
 // 字符串里写的 class 设置，根本不会经过 classList.add/className= 这些 JS 属性）。这两个也一起
 // 监控：只要塞进去的字符串里带 ql-phone-photo 或 simple-text-container，就记下来——顺便看看塞
 // 进去的那一刻字符串里是不是已经带着 custom- 了（如果是，说明这串 HTML 从源头拼出来就是这个名
 // 字，不是后来改的；调用栈能告诉我们这串 HTML 到底是谁拼出来、塞进页面的）。
 const origInnerHTMLDesc=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
 if(origInnerHTMLDesc?.set){
  Object.defineProperty(Element.prototype,'innerHTML',{configurable:true,enumerable:origInnerHTMLDesc.enumerable,get:origInnerHTMLDesc.get,set(value){
   if(typeof value==='string'&&/ql-phone-photo|simple-text-container/.test(value)){
    const already=/custom-ql-phone-photo|custom-simple-text-container/.test(value);
    record('innerHTML=　（塞进去的字符串'+(already?'已经带custom-前缀了':'还是原名，没有custom-')+'）',this,[value.length>200?value.slice(0,200)+'……(截断)':value]);
   }
   return origInnerHTMLDesc.set.call(this,value);
  }});
 }
 const origInsertAdjacentHTML=Element.prototype.insertAdjacentHTML;
 Element.prototype.insertAdjacentHTML=function(position,text){
  if(typeof text==='string'&&/ql-phone-photo|simple-text-container/.test(text)){
   const already=/custom-ql-phone-photo|custom-simple-text-container/.test(text);
   record('insertAdjacentHTML('+position+')　（'+(already?'已经带custom-前缀了':'还是原名，没有custom-')+'）',this,[text.length>200?text.slice(0,200)+'……(截断)':text]);
  }
  return origInsertAdjacentHTML.call(this,position,text);
 };
 qlClassWatchRestore=()=>{
  try{clsProto.add=origAdd;clsProto.remove=origRemove;clsProto.toggle=origToggle;if(origReplace)clsProto.replace=origReplace;if(origClassNameDesc)Object.defineProperty(Element.prototype,'className',origClassNameDesc);if(origInnerHTMLDesc)Object.defineProperty(Element.prototype,'innerHTML',origInnerHTMLDesc);Element.prototype.insertAdjacentHTML=origInsertAdjacentHTML;}catch{}
  qlClassWatchArmed=false;qlClassWatchRestore=null;
 };
 setTimeout(()=>{if(qlClassWatchRestore){qlClassWatchRestore();status('改名监控已自动结束（60 秒到了，已恢复正常）。可以点"查看改名监控结果"看看抓到了什么。');}},60000);
}
function qlShowClassWatchLog(){
 if(!qlClassWatchLog.length){qlAlert(qlClassWatchArmed?'监控还在跑，目前还没抓到任何相关的 class 操作——去让照片消息重新渲染一次（小铅笔编辑/取消一下）再看看。':'没有监控记录：要么还没点"开启改名监控"，要么监控期间没发生相关操作（已经自动恢复了）。');return;}
 const report=qlClassWatchLog.slice(0,8).map((e,i)=>'#'+(i+1)+'　'+e.kind+'('+e.args.join(', ')+')　目标：<'+(e.tag||'?')+'>\n改之前的 class="'+e.before+'"\n调用栈（从这里往上，最多8层）：\n'+e.stack).join('\n\n————————\n\n');
 qlAlert(report);
}
function qlFindCustomPrefixRegexScripts(){
 const scripts=[];
 try{(Array.isArray(extension_settings?.regex)?extension_settings.regex:[]).forEach(r=>scripts.push({scope:'全局',...r}));}catch{}
 try{
  const ctx=getContext();
  const charRegex=ctx?.characters?.[ctx.characterId]?.data?.extensions?.regex_scripts;
  if(Array.isArray(charRegex))charRegex.forEach(r=>scripts.push({scope:'当前角色卡',...r}));
 }catch{}
 if(!scripts.length){qlAlert('没读到任何正则脚本（extension_settings.regex 是空的/读不到）。可能这个酒馆版本字段名不一样，这个办法走不通，还是得麻烦你去正则列表里手动翻一下、或者想办法导出发我。');return;}
 const hits=scripts.filter(r=>{try{return /custom-/.test((r.findRegex||'')+'|'+(r.replaceString||''));}catch{return false;}});
 if(!hits.length){qlAlert('扫了 '+scripts.length+' 条正则脚本（全局 + 当前角色卡自带的），查找/替换内容里都没有"custom-"这几个字。说明不是正则在改名字，可能是别的前端脚本直接在操作 DOM（比如 MutationObserver 回调里直接 element.classList.add/replace）。');return;}
 const report='一共扫了 '+scripts.length+' 条正则脚本，发现 '+hits.length+' 条的查找/替换内容里带"custom-"字样：\n\n'+hits.map(r=>'·「'+(r.scriptName||'(未命名)')+'」（'+r.scope+'，'+(r.disabled?'已禁用':'已启用')+'）').join('\n');
 qlAlert(report);
}
let qlPhoneLocateArmed=false,qlPhoneLocateTimer=null;
function qlArmPhoneLocate(){
 if(qlPhoneLocateArmed)return;
 qlPhoneLocateArmed=true;
 status('定位模式已开启：先关掉拾帧面板，再点一下那个粉色/白色卡片本身（文字那块，不是按钮），15 秒内有效，点了就会弹窗。');
 const handler=(event)=>{
  // 面板关闭按钮、面板本身的任何点击都不算数——不然面板一关就先触发到这个点击，弹出来的是
  // 面板自己的报告，等不到她真正点到底下聊天里的卡片。
  let path0;try{path0=(typeof event.composedPath==='function'?event.composedPath():[event.target]);}catch{path0=[event.target];}
  if(path0.some(n=>n&&n.nodeType===1&&(n.id==='shizhen-panel'||n.closest?.('#shizhen-panel'))))return;
  document.removeEventListener('click',handler,true);
  qlPhoneLocateArmed=false;clearTimeout(qlPhoneLocateTimer);
  let path;try{path=(typeof event.composedPath==='function'?event.composedPath():[event.target]).filter(n=>n&&n.nodeType===1);}catch{path=[event.target].filter(Boolean);}
  const describe=n=>{try{return n.tagName.toLowerCase()+(n.className&&typeof n.className==='string'&&n.className.trim()?('.'+n.className.trim().replace(/\s+/g,'.')):'');}catch{return '?';}};
  const chain=path.slice(0,14).map(describe);
  const hitIndex=path.findIndex(n=>{try{return n.classList?.contains('ql-phone-photo');}catch{return false;}});
  let report='点到的真实事件路径（从点击处往外，最多14层）：\n'+chain.join('\n↑ ')+'\n\n';
  report+=hitIndex>=0?('✅ 路径里找到了 .ql-phone-photo（第'+(hitIndex+1)+'层），说明这个元素确实存在，之前扫描没扫到可能是穿透逻辑本身还有遗漏。'):'❌ 整条事件路径里完全没有 .ql-phone-photo 这个 class——说明你点到的这个"卡片"，其实不是拾帧认得的那个元素（可能是别的东西渲染出来的同款样式）。';
  qlAlert(report);
 };
 document.addEventListener('click',handler,true);
 qlPhoneLocateTimer=setTimeout(()=>{document.removeEventListener('click',handler,true);qlPhoneLocateArmed=false;status('定位模式已超时关闭：15 秒内没有检测到（面板之外的）点击——如果你确实点了卡片但这里完全没反应，大概率是卡片在一个独立的 iframe 文档里，点击事件不会冒泡到这一层。');},15000);
}
function qlDiagnosePhonePhotos(){
 const blockedCounter={iframe:0,shadow:0};
 const docs=qlDeepRoots(document,0,[],blockedCounter);
 const all=docs.flatMap(root=>{try{return Array.from(root.querySelectorAll('.ql-phone-photo'));}catch{return [];}});
 const scoped=docs.flatMap(root=>{try{return Array.from(root.querySelectorAll('.mes[mesid] .mes_text .ql-phone-photo'));}catch{return [];}});
 if(!all.length){
  let msg='诊断：当前能访问到的范围（主文档 + 可访问的 iframe + 可访问的 open shadow DOM，共 '+docs.length+' 个 root）里一个 .ql-phone-photo 占位符都没找到。\n\n';
  if(blockedCounter.iframe)msg+='⚠️ 发现 '+blockedCounter.iframe+' 个 iframe 因为跨域/沙盒限制读不到内容——卡片很可能就藏在这里面，拾帧没办法直接访问。\n';
  msg+='其他可能：\n· 这条消息还没滚动加载到页面里（酒馆有虚拟滚动，老消息要滚上去才会真正出现在 DOM 里，往上翻一下再点诊断试试）；\n· 内容被包进了 closed 模式的 shadow DOM（这种没有公开接口能读，拾帧也无能为力，需要换别的排查方式）。';
  qlAlert(msg);return;
 }
 let report='找到 '+all.length+' 个占位符（共搜了 '+docs.length+' 个 root：主文档 + 可访问的 iframe/shadow DOM）；拾帧的扫描范围（.mes[mesid] .mes_text 内）能看到 '+scoped.length+' 个。\n';
 if(blockedCounter.iframe)report+='（另外还有 '+blockedCounter.iframe+' 个 iframe 因为跨域/沙盒限制没能读取，不计在上面的数字里）\n';
 if(all.length!==scoped.length)report+='⚠️ 有占位符不在拾帧能扫到的范围内——可能是别的正则/美化脚本把这段 HTML 嵌套到了奇怪的位置。\n';
 report+='插件启用：'+(cfg().enabled!==false?'是':'否')+'\n\n';
 all.forEach((el,i)=>{
  const mes=el.closest('.mes[mesid]');
  const inMesText=!!el.closest('.mes_text');
  const mesid=mes?.getAttribute('mesid')??'(找不到所属消息)';
  const trigger=el.querySelector('.ql-phone-trigger');
  const done=el.dataset.qlPhoneDone||'否';
  let display='?';try{display=getComputedStyle(el).display;}catch{}
  const visible=el.offsetParent!==null;
  const promptPreview=(el.dataset.qlPhonePrompt||el.querySelector('p')?.textContent||el.textContent||'').trim().slice(0,16);
  report+='#'+(i+1)+' 所属消息楼层='+mesid+'｜在mes_text内='+(inMesText?'是':'否')+'｜按钮='+(trigger?(trigger._qlBound?'有且已绑定点击':'有但未绑定点击'):'没有按钮')+'｜已生成标记='+done+'｜CSS display='+display+'｜肉眼可见='+(visible?'是':'否')+'\n文本开头："'+promptPreview+'……"\n\n';
 });
 qlAlert(report);
}
async function processPhonePhotos(){
 if(cfg().enabled===false)return;
 // 这段卡片可能被扔进 iframe，也可能被包进 open shadow DOM 里渲染（取决于她那边的前端美化框架），
 // 两种都不在 document.querySelectorAll 的默认可见范围内——qlDeepQueryAll 把两种都穿透一遍再找。
 const nodes=qlDeepQueryAll('.mes[mesid] .mes_text .ql-phone-photo');
 for(const el of nodes){
  const mes=el.closest('.mes[mesid]');if(!mes)continue;
  const host=el.closest('.mes_text');if(!host||isHostBeingEdited(host))continue;
  const messageIndex=Number(mes.getAttribute('mesid'));
  if(!Number.isInteger(messageIndex))continue;
  // 原始描述文字只在第一次遇到这个元素时记下来；后面内容会被换成按钮/已经隐藏，不能再从 DOM 里现读。
  let prompt=el.dataset.qlPhonePrompt;
  if(prompt==null){prompt=String(el.querySelector('p')?.textContent||el.textContent||'').trim();el.dataset.qlPhonePrompt=prompt;}
  if(!prompt)continue;
  const taskKey=phonePhotoTaskKey(mes,el,prompt);
  const stamp=messageStamp(messageIndex);
  const meta={messageIndex,chatId:getContext()?.chatId||null,character:getContext()?.name||null,characterName:getContext()?.name2||null,characterKey:getContext()?.characterId??null};
  const cached=(cfg().records||[]).filter(r=>r&&r.dataUrl&&r.taskKey===taskKey&&(r.source||'chat')==='phone'&&recordMatchesStamp(r,stamp)).sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0));
  if(cached.length){
   if(el.dataset.qlPhoneDone!=='1'){el.dataset.qlPhoneDone='1';el.style.display='none';}
   const card=addMessageImage(el.parentElement||host,cached[cached.length-1].dataUrl,prompt,taskKey,meta,el);
   if(card&&!card._qlPhoneSeeded){
    card._qlPhoneSeeded=true;card._qlCandidates=[];
    for(const item of cached)if(!card._qlCandidates.some(c=>sameImageSource(c.url,item.dataUrl)))card._qlCandidates.push({url:item.dataUrl,at:Number(item.at)||Date.now()});
    card._qlIndex=card._qlCandidates.length-1;card._qlRender?.();
   }
   continue;
  }
  let trigger=el.querySelector('.ql-phone-trigger');
  if(!trigger){
   el.classList.add('ql-phone-pending');
   const ownerDoc=el.ownerDocument||document;
   trigger=ownerDoc.createElement('button');trigger.type='button';trigger.className='menu_button ql-phone-trigger';trigger.textContent='点击生成图片';
   el.appendChild(trigger);
  }
  if(trigger._qlBound)continue;
  trigger._qlBound=true;
  trigger.addEventListener('click',async()=>{
   if(cfg().enabled===false){status('拾帧已停用；请先在偏好设置中重新启用插件。');return;}
   if(trigger.dataset.qlBusy==='1')return;
   if(!(qlBodyMangaV5Active()&&qlLooksLikeMangaV5Prompt(prompt))&&!await qlGuardMissingNames(prompt,getContext()))return;
   let key=taskKey;
   if(triggerRegistry.get(key)?.status==='succeeded')key=key+':edited:'+Date.now();
   const accepted=triggerRegistry.begin(key,{prompt,source:'phone',messageIndex});
   if(!accepted.accepted)return;
   triggerRegistry.markRunning(key);
   trigger.dataset.qlBusy='1';trigger.disabled=true;const oldText=trigger.textContent;trigger.textContent='转换中…';
   try{
    // 世界书这里写的是中文画面描述（"两人并肩走在雨中的街道"这种），不是 tag，不能直接丢给 NAI——
    // 复用取景区"中文转Tag"同一套LLM转换（跟随主API或她的独立配置），转完缓存在 dataset 里，
    // 重试时不用再转一遍。
    let tagPrompt=el.dataset.qlPhoneTag;
    if(!tagPrompt){tagPrompt=await qlConvertZhToTagText(prompt);if(tagPrompt)el.dataset.qlPhoneTag=tagPrompt;}
    if(!tagPrompt)throw new Error('中文转Tag没有返回内容，检查一下「中文转Tag」设置（跟随主API/独立配置）');
    trigger.textContent='生成中…';
    const generation=resolveChatImageGeneration(tagPrompt,getContext(),'phone');
    const url=await requestImage(generation.prompt,generation.negative,generation.vibe,generation.naiPromptData||null,null,generation.sizeOverride||'');
    storeChatRecord(url,prompt,key,{...meta,source:'phone',mesStamp:stamp},generation);
    el.dataset.qlPhoneDone='1';el.style.display='none';
    const card=addMessageImage(el.parentElement||host,url,prompt,key,{...meta,source:'phone'},el);
    card?._qlRender?.();
    triggerRegistry.markSucceeded(key,key+':candidate:'+Date.now());
   }catch(error){
    triggerRegistry.markFailed(key,error?.message||String(error));
    trigger.dataset.qlBusy='0';trigger.disabled=false;trigger.textContent='重试生图';
    qlAlert('拾帧生成失败：'+(error?.message||String(error)));
    return;
   }
  });
 }
}
function observeStatusbarFrames(){
 const attach=doc=>{
  if(!doc)return;
  // 以 body 元素（而不是 document）为键：前端框架用 document.open()/write() 往同一个 iframe 文档里重写内容时，document 对象不变但 body 被换掉，
  // 挂在旧 body 上的观察器就失效了；按 body 判断才能发现“换了新 body”并重新挂载。
  const target=doc.body||doc.documentElement;if(!target||statusbarObservedDocs.has(target))return;
  statusbarObservedDocs.add(target);
  // 观察器偶尔会漏掉 iframe 内的变化：用户在状态栏里点任何东西（如“点击生成画面”）后，主动补扫几次。
  if(doc!==document&&!doc._qlClickHooked){doc._qlClickHooked=true;doc.addEventListener('click',()=>{
   [40,300,1000].forEach(ms=>setTimeout(()=>processStatusbarFrames().catch(e=>{}),ms));
  },true);}
  const observer=new MutationObserver(()=>{attachFrames();processStatusbarFrames().catch(e=>{console.warn('[拾帧 Lite] 状态栏触发失败',e);});});
  observer.observe(target,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});
  if(doc===document)statusbarObserver=observer;
 };
 const hookedIframes=new WeakSet();
 const attachFrames=()=>{
  const docs=collectStatusbarDocs();
  docs.forEach(attach);
  docs.forEach(d=>d.querySelectorAll('iframe').forEach(frame=>{
   // iframe（srcdoc/前端框架渲染的状态栏）加载完成会换成一份新的 document：之前挂在旧（about:blank）文档上的观察器就失效了，
   // 刷新页面后点状态栏里的按钮没有任何反应，直到点小铅笔让酒馆重绘才恢复。每个 iframe 在每次加载完成时重新挂一次。
   if(hookedIframes.has(frame))return;
   hookedIframes.add(frame);
   frame.addEventListener('load',()=>{attachFrames();processStatusbarFrames().catch(e=>console.warn('[拾帧 Lite] 状态栏触发失败',e));});
  }));
 };
 attachFrames();
 processStatusbarFrames().catch(e=>console.warn('[拾帧 Lite] 状态栏触发失败',e));
 // 兜底轮询：iframe 的加载时机五花八门，事件/观察器偶尔漏掉时，隔一会儿补扫一次。
 setInterval(()=>{if(cfg().enabled===false||!document.querySelector('iframe'))return;attachFrames();processStatusbarFrames().catch(()=>{});},2000);
}

const themePalettes={mist:{accent:'#7f98ad',panel:'rgba(224,232,238,.96)',card:'rgba(239,243,246,.92)',text:'#344653',muted:'#657784',border:'rgba(100,125,145,.28)',field:'rgba(250,252,253,.92)'},sage:{accent:'#849b8c',panel:'rgba(225,234,226,.97)',card:'rgba(240,245,239,.94)',text:'#3c5044',muted:'#687a6d',border:'rgba(103,133,111,.28)',field:'rgba(250,252,248,.94)'},lavender:{accent:'#9a91b0',panel:'rgba(233,229,240,.97)',card:'rgba(246,243,249,.94)',text:'#4c465b',muted:'#777083',border:'rgba(140,127,164,.28)',field:'rgba(253,251,255,.94)'},oat:{accent:'#b09c82',panel:'rgba(239,232,220,.97)',card:'rgba(250,246,238,.94)',text:'#554b3e',muted:'#817565',border:'rgba(158,137,109,.28)',field:'rgba(255,252,246,.94)'},ink:{accent:'#8296aa',panel:'rgba(39,49,61,.98)',card:'rgba(49,61,74,.96)',text:'#e2e8ee',muted:'#aebbc7',border:'rgba(145,164,181,.25)',field:'rgba(31,41,52,.96)'}};
function resolveThemePalette(preset,customColor){if(preset==='custom'){const accent=/^#[0-9a-f]{6}$/i.test(String(customColor||''))?customColor:'#9aaec2';return{accent,panel:'rgba(242,246,249,.98)',card:'rgba(252,253,254,.98)',text:'#35434d',muted:'#687680',border:'color-mix(in srgb, '+accent+' 32%, transparent)',field:'rgba(255,255,255,.98)'};}return themePalettes[preset]||null;}
function albumCreateThemeStyle(){const preset=cfg().themePreset==='custom'?'custom':(['sage','lavender','oat','ink'].includes(cfg().themePreset)?cfg().themePreset:'mist');let p=themePalettes[preset]||themePalettes.mist;if(preset==='custom'){const accent=/^#[0-9a-f]{6}$/i.test(String(cfg().themeColor||''))?cfg().themeColor:'#9aaec2';p={accent,card:'rgba(242,246,249,.98)',text:'#35434d',border:'transparent'};}return '--ql-create-bg:'+p.card+';--ql-create-text:'+p.text+';--ql-create-border:transparent;--ql-create-accent:'+p.accent+';';}
const QL_CUSTOM_SKELETON=`/* =====================================================================
   拾帧 Lite · 自定义风格 CSS（AI 协作说明 + 骨架）
   =====================================================================

   【给 AI 的任务说明】
   你拿到的是 SillyTavern 扩展「拾帧 Lite」的一份自定义风格 CSS，用户不会给你看仓库代码。
   请按用户的要求，只返回一份完整的 CSS（保留下面的变量块，可以增删后面的造型规则）。
   不要输出解释文字；需要说明时写在 CSS 注释里。这份 CSS 只会在用户选中该风格时生效。

   【你可以改什么】颜色、圆角、边框、阴影、字体、字号、间距、背景纹理/渐变，
   以及用伪元素（::before / ::after）加小装饰（SVG 小图标、角标、分隔线）。
   【你不要改什么】不要用 display:none / visibility:hidden 隐藏任何按钮或标签；
   不要改 #shizhen-panel 的 position / 宽高 / 定位；不要引用外部网络资源（图片、字体）；
   不要改变元素顺序和层级（本版不支持布局重排）。

   【写法规则】
   1. 颜色优先用变量（见下表），这样用户切换主题色时装饰也会跟着变；确实要写死的颜色请成套搭配。
   2. 面板上的变量是行内样式，覆盖它们必须写 !important（骨架里已经写好）。
   3. 需要在手机上（宽 360px 左右）仍然好用：按钮可点区域不要小于 32px，文字不要小于 11px。
   4. 弹窗不在面板里（挂在页面最外层），所以下面“作用范围”的选择器组要一起写变量，弹窗才会同色。

   【主题变量】
   --ql-accent        点缀色（选中态、主按钮、滑条）
   --ql-panel         面板 / 弹窗底色
   --ql-card          卡片底色
   --ql-field         输入框、下拉框底色
   --ql-text          主要文字色
   --ql-muted         次要文字色
   --ql-border        边框色
   --ql-button-bg / --ql-button-hover / --ql-button-active   按钮常态 / 悬停 / 按下底色
   --ql-button-border / --ql-button-text                      按钮边框 / 文字色

   【稳定选择器地图】（都可以放心写样式）
   面板整体            #shizhen-panel
   顶栏 / 标题 / 关闭   .ql-header   .ql-brand strong   #ql-close
   主标签栏            .ql-tabs   .ql-tab   .ql-tab.active
   子标签              .ql-subtabs   .ql-subtab   .ql-subtab.active
   页面容器 / 卡片      .ql-page   .ql-card   .ql-card h3   .ql-record   .ql-muted（说明小字）
   偏好页可折叠卡片     偏好（设置）页那几张卡片是 <details class="ql-card"><summary>标题</summary>…</details>，
                       标题选择器是 .ql-card>summary 不是 .ql-card h3；展开/收起箭头已经占了
                       .ql-card>summary::before，想加装饰图标改用 ::after，别覆盖箭头。
   按钮                button   .ql-primary（主按钮）   .ql-secondary
   输入控件            input   textarea   select
   取景区生图按钮       #ql-generate
   影像缓存            .ql-cache-tile   .ql-cache-image   #ql-cache-footer
   Vibe 卡片           .ql-vcard   .ql-vthumb   .ql-vibe-group
   相册                .ql-album-card   .ql-album-create-card   .ql-album-library-shell
   详情弹窗            #ql-image-cache-modal   #ql-image-cache-modal .ql-cache-modal-panel
   确认 / 选择弹窗      .ql-qdialog-panel   .ql-album-move-panel
   放大图片弹窗         dialog.ql-viewfinder-lightbox
   聊天里的图片卡       #chat .ql-chat-image   .ql-statusbar-card

   【SVG 小配饰示例：颜色跟随主题（用 mask + 背景色，别把颜色写进 SVG）】
   #shizhen-panel .ql-card h3::before, #shizhen-panel .ql-card>summary::after{
     content:""; display:inline-block; width:14px; height:14px; margin-right:6px; vertical-align:-2px;
     background:var(--ql-accent);
     -webkit-mask:url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2l2.9 6.9L22 10l-5.5 4.8L18 22l-6-3.6L6 22l1.5-7.2L2 10l7.1-1.1z"/></svg>') center/contain no-repeat;
             mask:url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2l2.9 6.9L22 10l-5.5 4.8L18 22l-6-3.6L6 22l1.5-7.2L2 10l7.1-1.1z"/></svg>') center/contain no-repeat;
   }
   （上面是一颗星星，普通卡片写在标题前（.ql-card h3::before），偏好页可折叠卡片写在标题后
   （.ql-card>summary::after，因为 ::before 被展开箭头占了）；想换图案就换 path，想换位置就换选择器。）

   【作用范围】下面这组选择器 = :root（整个页面，悬浮球这类挂在 body 下面的小组件也靠它才能
   跟着换色） + 设置面板 + 详情弹窗 + 移动/选择弹窗 + 放大弹窗 + 下载面板。:root 那一层只写了
   --ql- 开头的变量，不会动 SillyTavern 自己的 --SmartTheme* 变量，所以不会把酒馆主界面的颜色
   也染了；后面几个选择器上额外重复一遍，是因为部分弹窗会在自己身上再重置一次变量，留着保险。
   ===================================================================== */
:root,
#shizhen-panel,
#ql-image-cache-modal,
.ql-detail-choice-overlay,
dialog.ql-viewfinder-lightbox,
[data-ql-download-sheet]{
  --ql-accent:#c0763a !important;
  --ql-panel:#fbf3e6 !important;
  --ql-card:#fffaf0 !important;
  --ql-field:#ffffff !important;
  --ql-text:#4a3a28 !important;
  --ql-muted:#8a7660 !important;
  --ql-border:rgba(120,90,50,.35) !important;
  --ql-button-bg:#f3e4cc !important;
  --ql-button-hover:#ecd8b8 !important;
  --ql-button-active:#e2c9a0 !important;
  --ql-button-border:rgba(120,90,50,.4) !important;
  --ql-button-text:#4a3a28 !important;
}

/* 以下是可选的造型示例：圆角、顶部标签栏、当前标签高亮。按需修改或删除。 */
#shizhen-panel{ border-radius:10px !important; }
#shizhen-panel .ql-tab{ border-radius:6px !important; }
#shizhen-panel button.ql-tab.active{ background:var(--ql-accent) !important; background-color:var(--ql-accent) !important; color:#fff !important; box-shadow:none !important; }
#shizhen-panel .ql-card{ border-radius:8px !important; }
`;

const QL_ALBUM_SKELETON=`/* =====================================================================
   拾帧 Lite · 影像美化自定义 CSS（AI 协作说明 + 骨架）
   =====================================================================

   【给 AI 的任务说明】
   你拿到的是 SillyTavern 扩展「拾帧 Lite」聊天正文里一整套"影像美化"的自定义 CSS，
   覆盖三个各自独立的 DOM 元素：①标题徽章 ②相册卡片（含未展开时的小按钮）③彩蛋聊天室。
   三者在同一套风格里是绑在一起切换的，不是只改其中一个就算完工。请按用户的要求，只返回
   一份完整的 CSS（保留下面的选择器写法，可以增删后面的造型规则）。不要输出解释文字；需要
   说明时写在 CSS 注释里。这份 CSS 只在用户选中该影像风格时生效。

   【一、标题徽章】title### 标记解析出来的那一行标题，是贴在相册卡片上方的独立元素，
   不在卡片内部，不能靠卡片的伪元素去写标题。
   #chat .ql-chat-image-title.ql-album-custom                              徽章外层（一行：左线+文字+右线）
   #chat .ql-chat-image-title.ql-album-custom .ql-chat-image-title-label   真正显示标题文字的胶囊/贴纸
   #chat .ql-chat-image-title.ql-album-custom .ql-chat-image-title-line    左右两条装饰线（默认不显示，想要就自己打开）
   #chat .ql-chat-image-title.ql-album-custom .ql-chat-image-title-line-l  左边那条
   #chat .ql-chat-image-title.ql-album-custom .ql-chat-image-title-line-r  右边那条
   标题文字长短不定，徽章外层务必写 width:100%+justify-content:center（让装饰线去占满
   两侧剩余空间），标签本身写 flex-shrink:0+white-space:nowrap（保持单行自适应宽度，
   不要被挤到内部换行撑成两行）。骨架里的示例已经是这个写法，照抄即可。

   【二、相册卡片 + 未展开按钮】
   #chat .ql-chat-image.ql-album-custom          卡片外框（里面是一张 <img> 和一排 .ql-chat-image-controls 按钮）
   #chat .ql-chat-image.ql-album-custom > img     照片本身
   #chat .ql-chat-image.ql-album-custom .ql-chat-image-controls button   卡片上的小按钮
   #chat .mes_text .ql-inline-image-trigger.ql-album-custom              图片未展开时的小按钮
   卡片上还能用 ::after 写一条纯装饰性的"页脚"小字（不是标题，骨架里有示例）。

   【三、彩蛋聊天室】点开按钮后展开的聊天面板，折叠态只显示一个小按钮；结构固定，
   下面都是真实存在的选择器，照着改颜色/边框就行，不用自己发明新结构：
   #chat .ql-egg-chat.ql-album-custom                       最外层（折叠态下只显示按钮）
   #chat .ql-egg-chat.ql-album-custom .ql-egg-chat-trigger  折叠态的小按钮
   #chat .ql-egg-chat.ql-album-custom .ql-egg-chat-panel    展开后的面板外框（固定高度，内部滚动）
   #chat .ql-egg-chat.ql-album-custom .ql-egg-chat-header   顶部标题栏（sticky 吸顶）
   #chat .ql-egg-chat.ql-album-custom .ql-egg-room-name     左上角群聊名字小标签
   #chat .ql-egg-chat.ql-album-custom .ql-egg-room-count    人数小标签
   #chat .ql-egg-chat.ql-album-custom .ql-egg-info-toggle   信息按钮（展开/收起群详情）
   #chat .ql-egg-chat.ql-album-custom .ql-egg-chat-close    关闭按钮
   #chat .ql-egg-chat.ql-album-custom .ql-egg-info-drawer   群详情抽屉
   #chat .ql-egg-chat.ql-album-custom .ql-egg-divider       开场白和对话之间的分隔线
   #chat .ql-egg-chat.ql-album-custom .ql-egg-avatar        每条消息的头像框（圆角正方形）
   #chat .ql-egg-chat.ql-album-custom .ql-egg-narrator-name / .ql-egg-msg-name     说话人名字小标签
   #chat .ql-egg-chat.ql-album-custom .ql-egg-narrator-bubble / .ql-egg-msg-bubble 对话气泡
   #chat .ql-egg-chat.ql-album-custom .ql-egg-msg-right .ql-egg-msg-bubble         自己这边(靠右)的气泡，一般换个底色跟对方区分开
   #chat .ql-egg-chat.ql-album-custom .ql-egg-chat-hint     "点击继续"之类的小提示条

   【你可以改什么】颜色、边框、圆角、阴影、字体、字号、内边距、背景纹理/渐变。
   卡片上可以用伪元素（::after）加装饰性文字/图案，伪元素要用 position:absolute 并留好 padding。
   【你不要改什么】不要隐藏按钮、照片或聊天室里任何一条消息（display:none / visibility:hidden）；
   不要改元素顺序；不要引用外部网络资源；不要用 position:fixed。

   【写法规则】
   1. 只写和上面这些选择器相关的规则；插件会自动给每条声明补 !important，所以不必自己写。
   2. 手机上卡片宽度约 300–340px、聊天室面板宽度跟手机屏幕差不多：文字不要小于 11px，
      按钮可点区域不要小于 28px。
   3. 照片宽度应保持 width:100%; height:auto。
   4. 三部分的主色、字体、边框粗细尽量统一，不然切到这套风格时会像拼凑的。
   ===================================================================== */
#chat .ql-chat-image-title.ql-album-custom{
  width:100%; justify-content:center; gap:8px;
}
#chat .ql-chat-image-title.ql-album-custom .ql-chat-image-title-label{
  flex-shrink:0; white-space:nowrap;
  padding:4px 16px; background:#FFFFFF; border:2px solid #8E9C8F; border-radius:999px;
  color:#4A5A4E; font:700 13px/20px system-ui,"PingFang SC","Microsoft YaHei",sans-serif; letter-spacing:.08em;
  box-shadow:0 3px 8px rgba(0,0,0,.12);
}
#chat .ql-chat-image.ql-album-custom{
  position:relative; box-sizing:border-box; overflow:visible;
  padding:14px 14px 34px; border:2px solid #8E9C8F; border-radius:12px;
  background:#F4F2EA; color:#4A5A4E; box-shadow:0 6px 14px rgba(0,0,0,.16);
  font-family:system-ui,"PingFang SC","Microsoft YaHei",sans-serif;
}
#chat .ql-chat-image.ql-album-custom::after{
  content:"页脚写这里"; position:absolute; left:0; right:0; bottom:8px;
  text-align:center; font:600 12px/20px system-ui,"PingFang SC","Microsoft YaHei",sans-serif; opacity:.8;
}
#chat .ql-chat-image.ql-album-custom > img{
  display:block; width:100%; height:auto; border:1px solid #8E9C8F; border-radius:6px;
}
#chat .ql-chat-image.ql-album-custom .ql-chat-image-controls{ position:relative; z-index:2; }
#chat .ql-chat-image.ql-album-custom .ql-chat-image-controls button{
  color:#4A5A4E; background:#FFFFFF; border:1px solid #8E9C8F; border-radius:8px;
}
#chat .mes_text .ql-inline-image-trigger.ql-album-custom{
  color:#4A5A4E; background:#F4F2EA; border:1px solid #8E9C8F; border-radius:10px;
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-chat-trigger{
  background:#F4F2EA; border:1px solid #8E9C8F; color:#4A5A4E;
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-chat-panel{
  border:2px solid #8E9C8F; border-radius:10px; background:#F4F2EA; box-shadow:0 6px 14px rgba(0,0,0,.16);
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-chat-header{
  background:#FFFFFF; border-bottom:1px solid #8E9C8F;
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-room-name{
  background:#8E9C8F; color:#FFFFFF;
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-room-count,
#chat .ql-egg-chat.ql-album-custom .ql-egg-info-toggle,
#chat .ql-egg-chat.ql-album-custom .ql-egg-chat-close{
  border:1px solid #8E9C8F; background:#FFFFFF; color:#4A5A4E;
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-divider{ background:#8E9C8F; }
#chat .ql-egg-chat.ql-album-custom .ql-egg-avatar{ border:1px solid #8E9C8F; }
#chat .ql-egg-chat.ql-album-custom .ql-egg-narrator-name,
#chat .ql-egg-chat.ql-album-custom .ql-egg-msg-name{
  background:#8E9C8F; color:#FFFFFF;
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-narrator-bubble,
#chat .ql-egg-chat.ql-album-custom .ql-egg-msg-bubble{
  border:1px solid #8E9C8F; background:#FFFFFF; color:#4A5A4E;
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-msg-right .ql-egg-msg-bubble{
  background:#8E9C8F; color:#FFFFFF;
}
#chat .ql-egg-chat.ql-album-custom .ql-egg-chat-hint{
  border:1px dashed #8E9C8F; color:#4A5A4E;
}
`;
function qlCustomAlbumStyles(){return (cfg().customAlbumStyles||[]).filter(item=>item&&item.id&&typeof item.css==='string');}
// 只注入“当前选中的”那一套；先放一段重置（清掉伪元素），用户 CSS 写在后面覆盖它。
function qlApplyCustomAlbumCss(style){
 const id=typeof style==='string'&&style.startsWith('custom:')?style.slice(7):'';
 const item=id?qlCustomAlbumStyles().find(x=>x.id===id):null;
 let node=document.getElementById('ql-custom-album-css');
 if(!item){node?.remove();return;}
 if(!node){node=document.createElement('style');node.id='ql-custom-album-css';document.head.appendChild(node);}
 const reset='#chat .ql-chat-image.ql-album-custom::before,#chat .ql-chat-image.ql-album-custom::after{content:none;display:block;border:0;background:none;box-shadow:none;transform:none;margin:0;padding:0;inset:auto;width:auto;height:auto;animation:none;opacity:1;filter:none}\n#chat .ql-chat-image.ql-album-custom>img{padding:0;background:none;box-shadow:none;max-height:none;filter:none}\n';
 const boosted=qlBoostCustomCss(reset+String(item.css));
 if(node.textContent!==boosted)node.textContent=boosted;
}
function qlRenderAlbumStyleOptions(){
 const select=$('#ql-chat-album-style');if(!select)return;
 const current=cfg().chatAlbumStyle||'follow';
 select.querySelectorAll('option[data-custom]').forEach(o=>o.remove());
 for(const item of qlCustomAlbumStyles()){const o=document.createElement('option');o.value='custom:'+item.id;o.dataset.custom='1';o.textContent='✦ '+(item.name||'自定义影像');select.appendChild(o);}
 select.value=[...select.options].some(o=>o.value===current)?current:'follow';
 const pick=$('#ql-ca-pick');
 if(pick){const keep=pick.value;pick.innerHTML='<option value="">＋ 新建影像风格</option>'+qlCustomAlbumStyles().map(item=>'<option value="'+esc(item.id)+'">'+esc(item.name||'自定义影像')+'</option>').join('');pick.value=[...pick.options].some(o=>o.value===keep)?keep:'';}
}
function qlCustomStyles(){return (cfg().customStyles||[]).filter(item=>item&&item.id&&typeof item.css==='string');}
// 自定义风格写进来的 CSS 常常压不过插件自带的 !important 规则（默认“柔和”风格会从底下透出来）。
// 这里在注入前做一次“提权”：每个选择器里的第一个 #id 叠写一次（特异性 +1 个 id），每条声明补 !important。
// 用户自己写了 !important 的不动；@keyframes / @font-face 原样保留；@media / @supports 递归处理。
function qlBoostCustomCss(css){
 const src=String(css||'').replace(/\/\*[\s\S]*?\*\//g,'');
 const splitTop=(text,sep)=>{const out=[];let d=0,q='',cur='';for(let i=0;i<text.length;i++){const ch=text[i];if(q){cur+=ch;if(ch==='\\'){cur+=text[++i]||'';}else if(ch===q)q='';continue;}if(ch==='"'||ch==="'"){q=ch;cur+=ch;continue;}if(ch==='('||ch==='[')d++;else if(ch===')'||ch===']')d--;if(ch===sep&&d===0){out.push(cur);cur='';}else cur+=ch;}out.push(cur);return out;};
 const boostSel=sel=>{sel=sel.trim();if(!sel)return sel;return sel.replace(/#([A-Za-z_][\w-]*)/,'#$1#$1');};
 const boostBody=body=>splitTop(body,';').map(d=>d.trim()).filter(Boolean).map(d=>/!important\s*$/i.test(d)?d:d+' !important').join(';');
 const run=text=>{
  let out='',i=0;
  while(i<text.length){
   const open=text.indexOf('{',i);
   if(open<0){out+=text.slice(i);break;}
   const head=text.slice(i,open).trim();
   let depth=1,j=open+1;
   while(j<text.length&&depth>0){const ch=text[j];if(ch==='"'||ch==="'"){const q=ch;j++;while(j<text.length&&text[j]!==q){if(text[j]==='\\')j++;j++;}}else if(ch==='{')depth++;else if(ch==='}')depth--;j++;}
   const inner=text.slice(open+1,j-1);
   if(head.startsWith('@')){
    if(/^@(media|supports|layer|container)/i.test(head))out+=head+'{'+run(inner)+'}\n';
    else out+=head+'{'+inner+'}\n';
   }else out+=splitTop(head,',').map(boostSel).join(',')+'{'+boostBody(inner)+'}\n';
   i=j;
  }
  return out;
 };
 try{return run(src);}catch(e){console.warn('[拾帧] 自定义风格提权失败，按原样注入',e);return String(css||'');}
}
function qlApplyCustomStyleCss(css){
 let node=document.getElementById('ql-custom-style-css');
 if(!css){node?.remove();return;}
 if(!node){node=document.createElement('style');node.id='ql-custom-style-css';document.head.appendChild(node);}
 const boosted=qlBoostCustomCss(css);
 if(node.textContent!==boosted)node.textContent=boosted;
}
// ===== 角色名单占位符 {{拾帧角色列表}} =====
// 世界书里写 {{拾帧角色列表}}，发给模型前替换成「角色词库」里当前可用的角色名单（当前卡的词条 + 未绑定词条 + 用户外貌），
// 让模型知道哪些角色要直接写名字（外貌由插件固定注入），名单外的才按原创角色自己写外貌。
const QL_ROSTER_TOKEN='拾帧角色列表';
function qlRosterText(context=getContext()){
 const s=cfg(),cardKey=context?.characterId==null?'':String(context.characterId);
 const cardAvatar=String(context?.characters?.[context?.characterId]?.avatar||'');
 const userName=String(context?.name1||'').trim();
 const lines=[];
 for(const e of (s.characters||[])){
  if(!e||typeof e!=='object')continue;
  const names=String(e.name||'').split('|').map(x=>x.trim()).filter(Boolean);
  if(!names.length||!String(e.appearance||'').trim())continue;
  const isUser=e.characterKey==='__user__';
  if(isUser&&e!==qlActiveUserEntry(s,userName))continue;
  const unbound=e.characterKey==null||e.characterKey==='';
  if(!isUser&&!unbound&&!qlEntryMatchesCard(e,cardKey,cardAvatar))continue;
  if(isUser&&userName&&!names.some(n=>n.toLowerCase()===userName.toLowerCase()))names.push(userName);
  lines.push(names.length>1?names[0]+'（也可写：'+names.slice(1).join(' / ')+'）':names[0]);
 }
 if(userName&&!qlActiveUserEntry(s,userName))lines.push('（当前用户角色「'+userName+'」不在名单里：不要写名字，按人设直接写外貌 tag）');
 return lines.length?lines.join('\n'):'（角色词库里暂时没有可用的角色词条）';
}
// ===== 角色外貌参考占位符 {{拾帧外貌参考}}（「模型自写」模式专用） =====
// 跟 {{拾帧角色列表}} 取的是同一批角色词条，但这里把外貌一起带出来：「模型自写」模式下
// 拾帧不再往提示词里注入外貌，模型自己写外貌（不写名字，跟原来 C1 的写法一致），所以得先知道外貌长什么样。
const QL_APPEARANCE_TOKEN='拾帧外貌参考';
function qlAppearanceRefText(context=getContext()){
 const s=cfg(),cardKey=context?.characterId==null?'':String(context.characterId);
 const cardAvatar=String(context?.characters?.[context?.characterId]?.avatar||'');
 const userName=String(context?.name1||'').trim();
 const lines=[];
 for(const e of (s.characters||[])){
  if(!e||typeof e!=='object')continue;
  const names=String(e.name||'').split('|').map(x=>x.trim()).filter(Boolean);
  const appearance=String(e.appearance||'').trim();
  if(!names.length||!appearance)continue;
  const isUser=e.characterKey==='__user__';
  if(isUser&&e!==qlActiveUserEntry(s,userName))continue;
  const unbound=e.characterKey==null||e.characterKey==='';
  if(!isUser&&!unbound&&!qlEntryMatchesCard(e,cardKey,cardAvatar))continue;
  if(isUser&&userName&&!names.some(n=>n.toLowerCase()===userName.toLowerCase()))names.push(userName);
  lines.push(names[0]+'：'+appearance);
 }
 return lines.length?lines.join('\n'):'（角色词库里暂时没有可用的角色外貌条目）';
}
// 生图前拦截：提示词里有「词库里没有的中文角色名」时弹窗，让用户去补外貌，而不是把名字原样交给 NAI（会白花点数）。
function qlOpenCharacterEditorFor(name){
 try{
  const overlay=document.querySelector('#ql-overlay');if(overlay){overlay.hidden=false;document.body.classList.add('ql-modal-open');}
  const click=sel=>{const el=document.querySelector(sel);if(el)el.click();return !!el;};
  click('#shizhen-panel button.ql-tab[data-page="wordbank"]');
  click('#shizhen-panel button.ql-subtab[data-subpage="character-library"]');
  const ctx=getContext(),card=document.querySelector('#ql-character-card');
  if(card){const want=ctx?.characterId==null?'':String(ctx.characterId);if(want!==''&&[...card.options].some(o=>o.value===want))card.value=want;else if(!card.value&&card.options.length>1)card.selectedIndex=1;}
  setTimeout(()=>{
   click('#ql-character-start');
   setTimeout(()=>{
    click('#ql-character-library-add')||click('[data-character-add]');
    setTimeout(()=>{const input=document.querySelector('#ql-character-name');if(input){input.value=name;input.focus();}},60);
   },80);
  },60);
 }catch(e){console.warn('[拾帧] 打开角色词条编辑失败',e);}
}
async function qlGuardMissingNames(prompt,context=getContext()){
 if(['go','strip'].includes(qlMissingAction()))return true;
 let missing=[];
 try{missing=qlReplaceCharacterNames(prompt,context,{silent:true}).missing||[];}catch{}
 if(!missing.length)return true;
 const list=missing.map(n=>'「'+n+'」').join('、');
 const result=await qlDialog({title:'角色词库里没有这些角色',message:list+' 没有在角色词库里找到。如果仍然生成，名字会被去掉，这个人物就没有固定外貌（括号里写了外貌的话会保留）。\n\n可以先去添加这个角色的外貌（最简一行也行，比如 1boy, black short hair），再回来重新生成。',okLabel:'去添加外貌',extraLabel:'仍然生成',cancelLabel:'取消'});
 if(result==='extra')return true;
 if(result===true)qlOpenCharacterEditorFor(missing[0]);
 return false;
}
// ===== 触屏双击识别 =====
// 只有“手指几乎没动、按下时间很短”的触摸才算一次轻点；滑动、长按、滚动页面都不算。
// 两次轻点要在 gap 毫秒内、落点相距不远才算双击。这样下滑滚动时连续两次手势不会误触发重 Roll，
// 而真正的双击（哪怕手指略有抖动）也不会因为别的组件抢走事件而漏掉。
function qlBindDoubleTap(el,{onDouble,onSingle=null,ignore=null,gap=480,maxMove=10,maxHold=380,maxDist=48}={}){
 let start=null,last=null,timer=null;
 const reset=()=>{start=null;};
 el.addEventListener('touchstart',e=>{
  if((ignore&&ignore(e))||(e.touches&&e.touches.length!==1)){reset();last=null;return;}
  const t=e.changedTouches[0];start={x:t.clientX,y:t.clientY,at:Date.now(),moved:false};
 },{passive:true});
 el.addEventListener('touchmove',e=>{
  if(!start)return;const t=e.changedTouches[0];
  if(Math.hypot(t.clientX-start.x,t.clientY-start.y)>maxMove){start.moved=true;last=null;if(timer){clearTimeout(timer);timer=null;}}
 },{passive:true});
 el.addEventListener('touchcancel',()=>{reset();last=null;},{passive:true});
 el.addEventListener('touchend',e=>{
  const s=start;reset();
  if(!s||(ignore&&ignore(e)))return;
  const t=e.changedTouches[0],now=Date.now();
  const tap=!s.moved&&Math.hypot(t.clientX-s.x,t.clientY-s.y)<=maxMove&&now-s.at<=maxHold;
  if(!tap){last=null;if(timer){clearTimeout(timer);timer=null;}return;}
  if(last&&now-last.at<gap&&Math.hypot(t.clientX-last.x,t.clientY-last.y)<=maxDist){
   e.preventDefault();e.stopPropagation();last=null;if(timer){clearTimeout(timer);timer=null;}
   onDouble(e);
  }else{
   last={x:t.clientX,y:t.clientY,at:now};
   if(timer)clearTimeout(timer);
   timer=setTimeout(()=>{timer=null;last=null;if(onSingle)onSingle();},gap);
  }
 },{passive:false});
}
// ===== 记录稳定标识 =====
// 记录列表是数组，新图用 unshift 插到最前，所有旧记录的下标都会 +1；而相册、提示词图集、底片页的格子里存的是“渲染当时的下标”。
// 渲染之后只要有新图生成，再点旧格子就会打开下标错位后的另一条记录（图和提示词对不上的“串位”）。
// 给每条记录一个稳定的 uid，打开详情时先用渲染时记下的 uid 找回这条记录当前所在的位置。
function qlSetPromptSourceFields(source,note){const sel=document.querySelector('#ql-prompt-source'),box=document.querySelector('#ql-prompt-source-note');if(!sel||!box)return;const other=source==='other';sel.value=other?'other':'original';box.value=other?String(note||''):'';box.hidden=!other;}
function qlPromptSourceBadge(p){if(!p||p.source!=='other')return '';const note=String(p.sourceNote||'').trim();const m=note.match(/https?:\/\/[^\s<>"'）)】]+/i);const label='他人的';if(m)return '<a class="ql-prompt-source-badge is-other" href="'+esc(m[0])+'" target="_blank" rel="noopener noreferrer" title="'+esc(note)+'">'+label+' ↗</a>';return '<span class="ql-prompt-source-badge is-other" '+(note?'title="'+esc(note)+'"':'')+'>'+label+(note?' · '+esc(note.length>14?note.slice(0,14)+'…':note):'')+'</span>';}
function qlUidOf(record){
 if(record&&typeof record==='object'&&!record.uid)record.uid='r'+Math.random().toString(36).slice(2,9)+Date.now().toString(36).slice(-4);
 return record?.uid||'';
}
function qlResolveRecordIndex(uid,fallbackIndex){
 const list=cfg().records||[];
 if(uid){const k=list.findIndex(r=>r&&r.uid===uid);if(k>=0)return k;}
 return fallbackIndex;
}
function qlInstallRoster(){
 const run=()=>{try{return qlRosterText();}catch(e){console.warn('[拾帧] 生成角色名单失败',e);return '';}};
 const runAppearance=()=>{try{return qlAppearanceRefText();}catch(e){console.warn('[拾帧] 生成角色外貌参考失败',e);return '';}};
 // 方式一：注册酒馆宏（新旧版本接口不同，逐个尝试）。
 try{const ctx=getContext();if(typeof ctx?.registerMacro==='function'){ctx.registerMacro(QL_ROSTER_TOKEN,run);ctx.registerMacro(QL_APPEARANCE_TOKEN,runAppearance);}}catch(e){console.warn('[拾帧] registerMacro 失败',e);}
 import('/scripts/macros.js').then(m=>{try{if(m?.MacrosParser?.registerMacro){m.MacrosParser.registerMacro(QL_ROSTER_TOKEN,run);m.MacrosParser.registerMacro(QL_APPEARANCE_TOKEN,runAppearance);}}catch(e){console.warn('[拾帧] MacrosParser 注册失败',e);}}).catch(()=>{});
 // 方式二（兜底）：宏没被酒馆展开时，在请求发出前把残留的占位符替换掉。
 const token='{{'+QL_ROSTER_TOKEN+'}}',appearanceToken='{{'+QL_APPEARANCE_TOKEN+'}}';
 const fix=text=>{
  if(typeof text!=='string')return text;
  if(text.includes(token))text=text.split(token).join(run());
  if(text.includes(appearanceToken))text=text.split(appearanceToken).join(runAppearance());
  return text;
 };
 if(eventSource&&event_types){
  if(event_types.CHAT_COMPLETION_PROMPT_READY)eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY,data=>{
   const chat=data?.chat;if(!Array.isArray(chat))return;
   for(const m of chat){
    if(typeof m?.content==='string')m.content=fix(m.content);
    else if(Array.isArray(m?.content))for(const p of m.content)if(p&&typeof p.text==='string')p.text=fix(p.text);
   }
  });
  if(event_types.GENERATE_AFTER_COMBINING_PROMPTS)eventSource.on(event_types.GENERATE_AFTER_COMBINING_PROMPTS,data=>{if(data&&typeof data.prompt==='string')data.prompt=fix(data.prompt);});
 }
}
function qlRenderStyleOptions(){
 const select=$('#ql-ui-style');if(!select)return;
 const current=cfg().uiStyle||'default';
 select.querySelectorAll('option[data-custom]').forEach(o=>o.remove());
 for(const item of qlCustomStyles()){const o=document.createElement('option');o.value='custom:'+item.id;o.dataset.custom='1';o.textContent='✦ '+(item.name||'自定义风格');select.appendChild(o);}
 select.value=[...select.options].some(o=>o.value===current)?current:'default';
 const pick=$('#ql-cs-pick');
 if(pick){const keep=pick.value;pick.innerHTML='<option value="">＋ 新建风格</option>'+qlCustomStyles().map(item=>'<option value="'+esc(item.id)+'">'+esc(item.name||'自定义风格')+'</option>').join('');pick.value=[...pick.options].some(o=>o.value===keep)?keep:'';}
}
// 外挂弹窗（相册三个点菜单、放大弹窗、选择弹窗、下载面板等）会被挂到面板之外，拿不到面板上的主题变量，
// 背景/文字就会变成透明或回落到写死的颜色。这里统一把面板当前生效的主题变量同步给它们。
const QL_POPUP_SELECTOR='.ql-album-menu-portal,dialog.ql-viewfinder-lightbox,dialog.ql-statusbar-tag-dialog,.ql-detail-choice-overlay,[data-ql-download-sheet],.ql-album-move-overlay,#ql-image-cache-modal';
const QL_THEME_VAR_KEYS=['--ql-accent','--ql-panel','--ql-card','--ql-text','--ql-muted','--ql-border','--ql-field','--ql-button-bg','--ql-button-hover','--ql-button-active','--ql-button-border','--ql-button-text','--SmartThemeBodyColor','--SmartThemeBorderColor','--SmartThemeBlurTintColor','--SmartThemeEmColor','--SmartThemeQuoteColor'];
function qlSyncPopupTheme(el){
 const panel=document.querySelector('#shizhen-panel');if(!panel||!el||el===panel||panel.contains(el))return;
 const cs=getComputedStyle(panel);
 for(const key of QL_THEME_VAR_KEYS){const value=cs.getPropertyValue(key).trim();if(value)el.style.setProperty(key,value);}
}
function qlSyncAllPopupThemes(){document.querySelectorAll(QL_POPUP_SELECTOR).forEach(qlSyncPopupTheme);}
function qlWatchPopupThemes(){
 if(window.__qlPopupThemeWatch)return;window.__qlPopupThemeWatch=true;
 const handle=records=>{for(const record of records)for(const node of record.addedNodes){if(node.nodeType!==1)continue;if(node.matches?.(QL_POPUP_SELECTOR))qlSyncPopupTheme(node);node.querySelectorAll?.(QL_POPUP_SELECTOR).forEach(qlSyncPopupTheme);}};
 const observer=new MutationObserver(handle);
 observer.observe(document.documentElement,{childList:true});
 if(document.body)observer.observe(document.body,{childList:true,subtree:true});
}
// 自绘的确认 / 输入 / 提示弹窗：替代浏览器自带的 confirm / prompt / alert（后者无法跟随主题，在手机上还常常显示为空白）。
function qlDialog({title='',message='',input=null,okLabel='确定',cancelLabel='取消',showCancel=true,extraLabel=''}={}){
 return new Promise(resolve=>{
  document.querySelector('.ql-qdialog')?.dispatchEvent(new CustomEvent('ql-dismiss'));
  const overlay=document.createElement('div');overlay.className='ql-detail-choice-overlay ql-qdialog';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');
  const panel=document.createElement('div');panel.className='ql-qdialog-panel';
  if(title){const h=document.createElement('h3');h.textContent=title;panel.append(h);}
  if(message){const p=document.createElement('p');p.className='ql-qdialog-message';p.textContent=message;panel.append(p);}
  let field=null;
  if(input){field=document.createElement('input');field.type='text';field.className='ql-qdialog-input';field.value=String(input.value??'');field.placeholder=input.placeholder||'';field.maxLength=input.maxLength||80;panel.append(field);}
  const actions=document.createElement('div');actions.className='ql-qdialog-actions';if(!showCancel)actions.classList.add('is-single');
  const cancel=document.createElement('button');cancel.type='button';cancel.className='menu_button';cancel.textContent=cancelLabel;
  const ok=document.createElement('button');ok.type='button';ok.className='menu_button ql-primary';ok.textContent=okLabel;
  let extra=null;if(extraLabel){extra=document.createElement('button');extra.type='button';extra.className='menu_button';extra.textContent=extraLabel;}
  if(showCancel)actions.append(cancel);if(extra)actions.append(extra);actions.append(ok);panel.append(actions);overlay.append(panel);
  let done=false;
  const finish=value=>{if(done)return;done=true;document.removeEventListener('keydown',onKey,true);overlay.remove();resolve(value);};
  const onKey=event=>{if(event.key==='Escape'){event.stopPropagation();finish(input?null:false);}else if(event.key==='Enter'&&(field||document.activeElement===ok)){event.preventDefault();finish(field?field.value:true);}};
  cancel.onclick=()=>finish(input?null:false);
  ok.onclick=()=>finish(field?field.value:true);
  if(extra)extra.onclick=()=>finish('extra');
  overlay.addEventListener('click',event=>{if(event.target===overlay&&showCancel)finish(input?null:false);});
  overlay.addEventListener('ql-dismiss',()=>finish(input?null:false));
  document.addEventListener('keydown',onKey,true);
  const host=document.querySelector('#ql-overlay');(host&&!host.hidden?host:document.body).append(overlay);
  qlSyncPopupTheme(overlay);
  setTimeout(()=>{(field||ok).focus();field?.select?.();},30);
 });
}
const qlConfirm=(message,options={})=>qlDialog({message,...options});
const qlPrompt=async(message,value='')=>{const result=await qlDialog({message,input:{value}});return result;};
const qlAlert=(message)=>{qlDialog({message,showCancel:false});};
const QL_UI_STYLES=['pixel','ccd','polaroid','scroll','cyber','win','crab','cat','news','purikura','receipt','comic'];
const qlHexToRgb=hex=>{const m=/^#?([0-9a-f]{6})$/i.exec(String(hex||''));if(!m)return null;const n=parseInt(m[1],16);return [(n>>16)&255,(n>>8)&255,n&255];};
const qlRgbToHex=(r,g,b)=>'#'+[r,g,b].map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('');
const qlLuma=([r,g,b])=>(0.2126*r+0.7152*g+0.0722*b)/255;
const qlMixRgb=(a,b,t)=>a.map((v,i)=>v*(1-t)+b[i]*t);
function qlHslToHex(h,s,l){s/=100;l/=100;const k=n=>(n+h/30)%12,a=s*Math.min(l,1-l),f=n=>l-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));return qlRgbToHex(f(0)*255,f(8)*255,f(4)*255);}
function qlHexToHsl(hex){const c=qlHexToRgb(hex)||[154,174,194];const [r,g,b]=c.map(v=>v/255);const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;let h=0;if(d){if(max===r)h=((g-b)/d)%6;else if(max===g)h=(b-r)/d+2;else h=(r-g)/d+4;h*=60;if(h<0)h+=360;}const l=(max+min)/2,s=d?d/(1-Math.abs(2*l-1)):0;return [Math.round(h),Math.round(s*100),Math.round(l*100)];}
// 界面风格：只给设置面板和弹窗挂 data 属性与几个颜色变量，具体外观都在 extension.css 的「界面风格」区块里。
function applyUiStyle(preset,customColor){
 const panel=$('#shizhen-panel');if(!panel)return;
 const root=document.documentElement;
 const wanted=String(cfg().uiStyle||'default');
 const customItem=wanted.startsWith('custom:')?qlCustomStyles().find(item=>'custom:'+item.id===wanted):null;
 qlApplyCustomStyleCss(customItem?customItem.css:'');
 const style=customItem?'custom':(QL_UI_STYLES.includes(wanted)?wanted:'default');
 const targets=[panel,root];
 if(style==='default'||style==='custom'){panel.removeAttribute('data-ql-style');root.removeAttribute('data-ql-style');if(style==='custom'){panel.setAttribute('data-ql-custom','1');root.setAttribute('data-ql-custom','1');}else{panel.removeAttribute('data-ql-custom');root.removeAttribute('data-ql-custom');}for(const el of targets)['--qs-user-accent','--qs-user-on','--qs-tint'].forEach(k=>el.style.removeProperty(k));}
 else{
  panel.removeAttribute('data-ql-custom');root.removeAttribute('data-ql-custom');
  panel.setAttribute('data-ql-style',style);root.setAttribute('data-ql-style',style);
  const usePreset=preset||cfg().themePreset||'mist',color=customColor||cfg().themeColor;
  // 选了别的配色/自选颜色：用它的点缀色；默认的雾灰蓝则保留每套风格自己的点缀色。
  let accent=null;
  if(usePreset!=='mist'){const p=resolveThemePalette(usePreset,color);accent=(usePreset==='custom'?color:p?.accent)||null;}
  let rgb=accent?qlHexToRgb(accent):null;
  if(rgb){
   const luma=qlLuma(rgb);
   // 深色底（CCD）上点缀色太暗会看不见，提亮；浅色底上点缀色太亮会看不见，压暗。
   if((style==='ccd'||style==='cyber')&&luma<0.3)rgb=qlMixRgb(rgb,[255,255,255],0.45);
   else if(style!=='ccd'&&style!=='cyber'&&luma>0.75)rgb=qlMixRgb(rgb,[0,0,0],0.25);
   const hex=qlRgbToHex(...rgb);
   const on=qlLuma(rgb)>0.55?'#1b1b1b':'#ffffff';
   const tint=Math.max(0,Math.min(24,Number(cfg().uiTint??8)));
   for(const el of targets){el.style.setProperty('--qs-user-accent',hex);el.style.setProperty('--qs-user-on',on);el.style.setProperty('--qs-tint',tint+'%');}
  }else for(const el of targets)['--qs-user-accent','--qs-user-on','--qs-tint'].forEach(k=>el.style.removeProperty(k));
 }
 const header=panel.querySelector('.ql-header');
 const brand=panel.querySelector('.ql-brand'),brandTitle=brand?.querySelector('strong'),brandSubtitle=brand?.querySelector('span');
 if(brandTitle&&brandSubtitle){
  if(style==='comic'){
   if(header){header.style.setProperty('background','#171717','important');header.style.setProperty('color','#fff','important');}
   brandTitle.style.setProperty('color','#fff','important');brandTitle.style.setProperty('-webkit-text-fill-color','#fff','important');brandTitle.style.setProperty('text-shadow','none','important');brandTitle.style.setProperty('-webkit-text-stroke','0 transparent','important');brandTitle.style.setProperty('filter','none','important');
   brandSubtitle.textContent='每一格，都是正在连载的故事。';brandSubtitle.style.setProperty('display','block','important');brandSubtitle.style.setProperty('color','#e8e8e8','important');brandSubtitle.style.setProperty('-webkit-text-fill-color','#e8e8e8','important');brandSubtitle.style.setProperty('font-size','11px','important');brandSubtitle.style.setProperty('line-height','1.45','important');brandSubtitle.style.setProperty('opacity','1','important');brandSubtitle.style.setProperty('text-shadow','none','important');
  }else{
   for(const el of [header,brandTitle,brandSubtitle])if(el)for(const key of ['background','color','-webkit-text-fill-color','text-shadow','-webkit-text-stroke','filter','display','font-size','line-height','opacity'])el.style.removeProperty(key);
   brandSubtitle.textContent='故事仍在继续，快门为你停留。';
  }
 }

 if(header){const d=new Date();header.setAttribute('data-ql-date',"'"+String(d.getFullYear()).slice(2)+' '+String(d.getMonth()+1).padStart(2,'0')+' '+String(d.getDate()).padStart(2,'0'));}
 const select=$('#ql-ui-style');if(select&&select.value!==wanted&&[...select.options].some(o=>o.value===wanted))select.value=wanted;
 try{if(!cfg().chatAlbumStyle||cfg().chatAlbumStyle==='follow')applyChatAlbumStyleToAll('follow');}catch{}
}
function applyTheme(preset,customColor){applyUiStyle(preset,customColor);const panel=$('#shizhen-panel');if(!panel)return;panel.querySelectorAll('#ql-custom-theme-style').forEach(x=>x.remove());const qlKeys=['--ql-accent','--ql-panel','--ql-card','--ql-text','--ql-muted','--ql-border','--ql-field','--ql-button-bg','--ql-button-hover','--ql-button-active','--ql-button-border','--ql-button-text'];const themeKeys=['--SmartThemeBodyColor','--SmartThemeBorderColor','--SmartThemeBlurTintColor','--SmartThemeEmColor','--SmartThemeQuoteColor','--SmartThemeUnderlineColor'];for(const key of [...qlKeys,...themeKeys])panel.style.removeProperty(key);const themedRoots=[document.querySelector('#ql-overlay'),document.querySelector('#ql-image-cache-modal'),document.querySelector('#extensionsMenu #ql-chat-launch'),...document.querySelectorAll('dialog.ql-viewfinder-lightbox,.ql-detail-choice-overlay')].filter(Boolean);const safePreset=preset==='custom'?'custom':(['sage','lavender','oat','ink'].includes(preset)?preset:'mist');const p=resolveThemePalette(safePreset,customColor)||themePalettes.mist;const buttonBg='color-mix(in srgb, '+p.accent+' 15%, '+p.card+')';const buttonHover='color-mix(in srgb, '+p.accent+' 25%, '+p.card+')';const buttonActive='color-mix(in srgb, '+p.accent+' 34%, '+p.card+')';const applyVars=element=>{for(const [key,value] of Object.entries({'--SmartThemeBodyColor':p.text,'--SmartThemeBorderColor':p.border,'--SmartThemeBlurTintColor':p.card,'--SmartThemeEmColor':p.accent,'--SmartThemeQuoteColor':p.muted,'--SmartThemeUnderlineColor':p.accent,'--ql-button-bg':buttonBg,'--ql-button-hover':buttonHover,'--ql-button-active':buttonActive,'--ql-button-border':p.border,'--ql-button-text':p.text,'--ql-accent':p.accent,'--ql-panel':p.panel,'--ql-card':p.card,'--ql-text':p.text,'--ql-muted':p.muted,'--ql-border':p.border,'--ql-field':p.field}))element.style.setProperty(key,value);};for(const root of themedRoots)applyVars(root);panel.style.setProperty('--ql-accent',p.accent);panel.style.setProperty('--ql-panel',p.panel);panel.style.setProperty('--ql-card',p.card);panel.style.setProperty('--ql-text',p.text);panel.style.setProperty('--ql-muted',p.muted);panel.style.setProperty('--ql-border',p.border);panel.style.setProperty('--ql-field',p.field);panel.style.setProperty('--ql-button-bg',buttonBg);panel.style.setProperty('--ql-button-hover',buttonHover);panel.style.setProperty('--ql-button-active',buttonActive);panel.style.setProperty('--ql-button-border',p.border);panel.style.setProperty('--ql-button-text',p.text);applyVars(panel);panel.style.color='var(--ql-text)';panel.style.background='var(--ql-panel)';
// 悬浮球、头像裁剪弹窗这类直接挂在 document.body 上、跟 #shizhen-panel 是兄弟关系的小组件，
// 够不着上面那些局部作用域的变量（CSS 自定义属性只往子孙元素传，不会跨兄弟）。这里把纯 ql-
// 前缀（不含会影响酒馆全局外观的 --SmartTheme*）的变量也写一份到 document.documentElement
// 上：以后不管谁在 body 下面新加什么浮动组件，只要它写 var(--ql-accent) 这种标准写法，
// 不用再手动把选择器加进 themedRoots/自定义骨架的作用范围列表，自动就能跟着换色。
{const rootOnlyVars={'--ql-accent':p.accent,'--ql-panel':p.panel,'--ql-card':p.card,'--ql-text':p.text,'--ql-muted':p.muted,'--ql-border':p.border,'--ql-field':p.field,'--ql-button-bg':buttonBg,'--ql-button-hover':buttonHover,'--ql-button-active':buttonActive,'--ql-button-border':p.border,'--ql-button-text':p.text};for(const [key,value] of Object.entries(rootOnlyVars))document.documentElement.style.setProperty(key,value);}
document.querySelectorAll('.ql-chat-image,#chat .ql-inline-image-trigger,.ql-statusbar-card,dialog.ql-viewfinder-lightbox,#extensionsMenu #ql-chat-launch').forEach(applyChatTheme);qlSyncAllPopupThemes();qlWatchPopupThemes();}
// ===== 本地应急备份：防酒馆闪退/回档丢图 =====
// save() 最终落盘走的是酒馆自己的 saveSettingsDebounced()——顾名思义是"防抖"，
// 持续操作（比如连着跑好几张图）会不断把落盘计时器往后推，真要是这当口酒馆进程崩了，
// 这些"还没来得及真正写进 settings.json"的最新记录就没了，表现上就很像"丢失记录回档"。
// 这里完全不碰酒馆自己的保存逻辑（不去猜它的落盘格式/接口，免得哪天酒馆一更新就写崩同步），
// 只是另外、独立地把最近的影像记录同步写一份进浏览器自己的 localStorage——这是浏览器进程自己的存储，
// 跟酒馆服务端进程是两码事，酒馆那边哪怕真崩了，只要浏览器/webview 没被清数据，这份备份还在。
// 写入节奏做成"连续操作最多攒 5 秒、停手 1.5 秒内必落盘"，不会被连续跑图无限往后拖。
const QL_LOCAL_BACKUP_KEY='shizhen_local_backup_v1';
let qlLocalBackupLast=0,qlLocalBackupTimer=null,qlLocalBackupPendingSince=0;
function qlWriteLocalBackupNow(){
 try{
  const c=cfg(),recs=(c.records||[]).slice(0,300).map(r=>({uid:qlUidOf(r),at:r.at,taskKey:r.taskKey,chatId:r.chatId,source:r.source,prompt:r.prompt,negative:r.negative,
   dataUrl:/^data:image\//i.test(r.dataUrl||'')?undefined:r.dataUrl,// 已转存酒馆服务器的图只备份路径；还没转存成功的 data URL 太大，跳过不备份。
   preset:r.preset,vibe:r.vibe&&r.vibe.name?{name:r.vibe.name}:undefined,size:r.size,provider:r.provider,model:r.model,imageState:r.imageState}));
  let chatIdHint='';try{chatIdHint=getContext()?.chatId||'';}catch{}
  localStorage.setItem(QL_LOCAL_BACKUP_KEY,JSON.stringify({savedAt:Date.now(),chatIdHint,records:recs}));
 }catch(e){console.warn('[拾帧] 本地应急备份写入失败（浏览器存储可能已满或被禁用）',e);}
 finally{qlLocalBackupLast=Date.now();qlLocalBackupPendingSince=0;qlLocalBackupTimer=null;}
}
function qlWriteLocalBackup(){
 const now=Date.now();
 if(!qlLocalBackupPendingSince)qlLocalBackupPendingSince=now;
 if(now-qlLocalBackupLast>=1500||now-qlLocalBackupPendingSince>=5000){clearTimeout(qlLocalBackupTimer);qlWriteLocalBackupNow();return;}
 clearTimeout(qlLocalBackupTimer);qlLocalBackupTimer=setTimeout(qlWriteLocalBackupNow,1500);
}
function qlReadLocalBackup(){
 try{const raw=localStorage.getItem(QL_LOCAL_BACKUP_KEY);if(!raw)return null;const data=JSON.parse(raw);return data&&Array.isArray(data.records)?data:null;}catch{return null;}
}
// 把本地备份里有、当前设置里没有的记录（按 uid 对比）补回来；已存在的 uid 不覆盖，只补缺的。
function qlRestoreFromLocalBackup(){
 const backup=qlReadLocalBackup();if(!backup||!backup.records.length)return {added:0,total:0};
 const c=cfg();c.records=Array.isArray(c.records)?c.records:[];
 const known=new Set(c.records.map(r=>r&&r.uid).filter(Boolean));
 let added=0;
 for(const r of backup.records){if(!r||!r.uid||known.has(r.uid)||!r.dataUrl)continue;c.records.unshift(r);known.add(r.uid);added++;}
 if(added){qlTrimRecords(c);save();}
 return {added,total:backup.records.length,savedAt:backup.savedAt};
}
function save(){ saveSettingsDebounced(); qlWriteLocalBackup(); }
function downloadJson(value,filename){const blob=new Blob([JSON.stringify(value,null,2)],{type:'application/json;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;a.style.display='none';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function exportVibeGroups(hideOriginalImages=false,sourceGroups=cfg().vibes||[]){
 const groups=(sourceGroups||[]).map(group=>{
  const clone=JSON.parse(JSON.stringify({...group,entries:Array.isArray(group.entries)?group.entries:[]}));delete clone.refs;
  if(!hideOriginalImages)return clone;
  const payloads=new Set((clone.entries||[]).map(entry=>String(entry?.image||'')).filter(value=>value.length>160));
  const placeholder='【原图已隐藏：导出时以文字占位】';
  const walk=(value,key='',insidePayload=false)=>{
   if(value==null||typeof value!=='object'){
    if(typeof value==='string'&&!insidePayload&&value.length>160&&(/^(?:image|thumbnail|preview|originalImage|sourceImage|referenceImage|imageData|image_data|thumbnailData|previewImage|original_image|source_image|reference_image)$/i.test(key)||/^data:image\//i.test(value)))return placeholder;
    return value;
   }
   if(Array.isArray(value))return value.map(item=>walk(item,key,insidePayload));
   const out={};
   for(const [childKey,childValue] of Object.entries(value)){
    const payloadBranch=insidePayload||/^(?:encodings?|encoding|encoded|encodedVibe|encoded_vibe|payload|base64|imageBase64|image_base64|vibeEncoding|vibe_encoding)$/i.test(childKey);
    if(!payloadBranch&&/^(?:thumbnail|preview|originalImage|sourceImage|thumbnailImage|previewImage|original_image|source_image|thumbnail_data|preview_data)$/i.test(childKey)&&typeof childValue==='string'&&childValue.length>80)out[childKey]=placeholder;
    else if(!payloadBranch&&/^image$/i.test(childKey)&&typeof childValue==='string'&&childValue.length>160&&!payloads.has(childValue))out[childKey]=placeholder;
    else out[childKey]=walk(childValue,childKey,payloadBranch);
   }
   return out;
  };
  clone.entries=(clone.entries||[]).map(entry=>{
   const copied={...entry};
   if(entry.raw&&typeof entry.raw==='object')copied.raw=walk(entry.raw,'raw',false);
   return copied;
  });
  if(clone.raw&&typeof clone.raw==='object')clone.raw=walk(clone.raw,'raw',false);
  if(clone.rawGroup&&typeof clone.rawGroup==='object')clone.rawGroup=walk(clone.rawGroup,'rawGroup',false);
  return clone;
 });
 return {format:'shizhen-vibe-export',version:1,exportedAt:new Date().toISOString(),hideOriginalImages:!!hideOriginalImages,groups};
}

function html(){return `<div id="ql-overlay" hidden><section id="shizhen-panel">
<header class="ql-header"><div class="ql-brand"><strong>拾帧</strong><span>故事仍在继续，快门为你停留。</span></div><button id="ql-close" class="menu_button ql-universal-close" type="button" aria-label="关闭拾帧" title="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>
<nav class="ql-tabs" aria-label="拾帧功能导航" role="tablist">
<button type="button" class="ql-tab active" data-page="generate" role="tab" aria-selected="true">取景</button>
<button type="button" class="ql-tab" data-page="library" role="tab" aria-selected="false">参数</button>
<button type="button" class="ql-tab" data-page="wordbank" role="tab" aria-selected="false">词笺</button>
<button type="button" class="ql-tab" data-page="history" role="tab" aria-selected="false">底片</button>
<button type="button" class="ql-tab" data-page="albums" role="tab" aria-selected="false">拾帧</button>
<button type="button" class="ql-tab" data-page="theater" role="tab" aria-selected="false">小剧场</button>
<button type="button" class="ql-tab" data-page="settings" role="tab" aria-selected="false">偏好</button>
<button type="button" class="ql-tab" data-page="prompt-gallery" role="tab" aria-selected="false" style="display:none">提示词图集</button>
</nav>
<div class="ql-page active" data-page-panel="generate" role="tabpanel">
<nav class="ql-subtabs" role="tablist" aria-label="取景分区"><button type="button" class="ql-subtab active" data-subpage="viewfinder" aria-selected="true">取景</button><button type="button" class="ql-subtab" data-subpage="workshop" aria-selected="false">工坊</button></nav>
<section class="ql-subpage active" data-subpage-panel="viewfinder">
<div class="ql-card ql-viewfinder-card"><div class="ql-viewfinder-heading"><h3>图片放置区</h3><div class="ql-viewfinder-actions" role="group" aria-label="图片操作"><span id="ql-gen-indicator" class="ql-gen-indicator" role="status" hidden>正在生图…</span><button id="ql-generate" class="menu_button ql-viewfinder-icon-button" type="button" aria-label="生成一张" title="生成一张"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 8.5h3l1.5-2h7l1.5 2h3A1.5 1.5 0 0 1 21.5 10v8A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18v-8A1.5 1.5 0 0 1 4 8.5Z"/><circle cx="12" cy="13.5" r="3.2"/><path d="M17.5 11h.01"/></svg></button><button id="ql-result-favorite" class="menu_button ql-viewfinder-icon-button" type="button" aria-label="收藏到角色相册" title="收藏到角色相册" disabled><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg></button><button id="ql-result-enlarge" class="menu_button ql-viewfinder-icon-button" type="button" aria-label="放大查看" title="放大查看" disabled><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 5 5"/></svg></button></div></div><p class="ql-muted">生成后可收藏图片，或自适应屏幕查看大图。</p><div class="ql-viewfinder-album-target"><label for="ql-result-album-target">收藏目标相册</label><select id="ql-result-album-target"><option value="">请选择角色卡相册</option></select><button id="ql-result-album-target-save" class="menu_button" type="button">保存</button></div><div class="ql-viewfinder-layout"><div id="ql-result" class="ql-image-stage"><div class="ql-image-placeholder">等待生成图片</div></div></div></div>

${qlVibeBenchHtml()}<div class="ql-card ql-llm-tag-box"><div class="ql-prompt-label-row"><label for="ql-prompt-zh">中文转Tag（可选）</label></div><textarea id="ql-prompt-zh" placeholder="用中文描述想要的画面，点「转换为Tag」会调用LLM转换成画面提示词（会整体替换下面的内容）"></textarea><div class="ql-row"><button id="ql-llm-tag-convert" type="button" class="menu_button ql-primary">转换为Tag</button><span id="ql-llm-tag-status" class="ql-muted"></span></div></div><div class="ql-card"><div class="ql-prompt-label-row"><label for="ql-prompt">画面提示词</label><button id="ql-prompt-clear" type="button" class="menu_button">清空</button></div><textarea id="ql-prompt" placeholder="画面提示词"></textarea></div>
<div class="ql-card ql-viewfinder-roles-card"><div class="ql-section-heading"><div><h3>角色外貌</h3><p class="ql-muted">提示词里的 boy A / girl B / character A / char1 或 1girl / 2girls 等标记会自动生成对应的外貌栏位；外貌会作为 NAI 的「角色提示词」单独提交（不再插进正文里），也可以手动填写、清空或从角色词库导入。</p></div><button id="ql-role-add" type="button" class="menu_button">添加角色</button></div><label class="ql-check ql-vf-generic-row"><input type="checkbox" id="ql-vf-generic"> 取景区注入男 / 女体型词（需先在「预设 → 通用词」里启用并选好词组）<b class="ql-check-state" id="ql-vf-generic-state"></b></label><p class="ql-muted">只管男 / 女体型词；提示词里已经写了体型时可以关掉这一项，避免重复。「通用画面」不受这个开关影响，常驻生效，要关可以去「预设 → 通用词」里单独关。</p><div id="ql-viewfinder-roles"></div><details class="ql-final-preview"><summary>查看最终提交给 NAI 的完整提示词</summary><pre id="ql-final-prompt-text"></pre><div class="ql-row"><button id="ql-final-prompt-copy" type="button" class="menu_button">复制完整提示词</button></div><p class="ql-muted">有角色外貌时分成两块提交：Base Prompt 是画师串、质量词、动作与场景；Character Prompts 是各角色的外貌，按角色 1、2…顺序排列。没有角色外貌时只提交一整段。你输入的原始画面提示词不会被改写。</p></details></div>
<div class="ql-card" id="ql-outfit-ref-card" hidden><h3>精准参考 <span class="ql-muted">（NAI V5 Precise Reference，实验）</span></h3><p class="ql-muted">上传一张图，V5 会照抄图里指定的那部分——角色长相、画风、服装，或角色+画风一起抄，不用再靠文字描述；只对下一次生成生效，不会保存，刷新或关闭面板就没了。暂不支持和工坊的图生图/局部重绘一起用。<b>每张参考图不管强度高低、固定额外消耗 5 点 Anlas，不算在 Opus 订阅的免费生成额度里，直接从订阅 Anlas / 付费 Anlas 扣。</b></p><label for="ql-outfit-ref-type">引用类型</label><select id="ql-outfit-ref-type"><option value="character&style">角色 + 画风</option><option value="character">角色</option><option value="style">画风</option><option value="costume">服装</option></select><label class="ql-inline-check" id="ql-outfit-ref-prefer-row"><input id="ql-outfit-ref-prefer-outfit" type="checkbox"> 同时沿用参考图里的服装（仅角色 / 角色+画风可选）<b class="ql-check-state" id="ql-outfit-ref-prefer-outfit-state"></b></label><div class="ql-row"><button id="ql-outfit-ref-upload-btn" type="button" class="menu_button">上传参考图</button><button id="ql-outfit-ref-clear" type="button" class="menu_button" hidden>清除</button></div><input id="ql-outfit-ref-file" type="file" accept="image/*" hidden><div id="ql-outfit-ref-preview" class="ql-muted">还没有上传参考图。</div><label for="ql-outfit-ref-strength">强度（1.0 ~ 5.0，越高越贴近参考图，默认 3）</label><input id="ql-outfit-ref-strength" type="number" min="1" max="5" step="0.1" value="3"><p class="ql-muted" id="ql-outfit-ref-hint"></p></div>
<div class="ql-card"><h3>影像配置</h3><label for="ql-active-config-mode">选择方式</label><select id="ql-active-config-mode"><option value="combo">选择组合（使用预设）</option><option value="separate">选择画师串 + 选择 Vibe</option></select><div id="ql-combo-config-row"><label for="ql-active-preset">选择预设组合</label><select id="ql-active-preset"><option value="-1">不使用组合</option></select></div><div id="ql-separate-config-row" hidden><label for="ql-active-artist">选择画师串</label><select id="ql-active-artist"><option value="-1">不使用画师串</option></select><label for="ql-active-vibe">选择 Vibe</label><select id="ql-active-vibe"><option value="-1">不使用 Vibe</option></select></div><div class="ql-row"><button id="ql-apply-preset" class="menu_button" type="button">应用组合</button><button id="ql-open-preset" class="menu_button" type="button">管理配置</button></div><p class="ql-muted">第一种直接使用已保存的预设组合；第二种分别选择画师串和 Vibe，两项可以独立设置。角色卡默认组合在「配置 → 预设」中管理。</p></div>
<div class="ql-card"><h3>模型参数</h3><label for="ql-fast-provider">生图后端</label><select id="ql-fast-provider"><option value="novelai">NovelAI 官网</option><option value="novelai-thirdparty">NovelAI 第三方</option></select><div id="ql-fast-openai" hidden><input id="ql-fast-model" value="gpt-image-1"><select id="ql-fast-size"><option value="auto">auto</option><option>1024x1024</option></select><select id="ql-fast-quality"><option>medium</option></select></div><div id="ql-fast-nai" hidden><label>NovelAI 模型</label><select id="ql-fast-nai-model"><option value="nai-diffusion-5-full">V5 Full（5F）</option><option value="nai-diffusion-5-curated">V5 Curated（5C）</option><option value="nai-diffusion-4-5-full">V4.5 Full</option><option value="nai-diffusion-4-5-curated">V4.5 Curated</option><option value="nai-diffusion-4-full">V4 Full</option><option value="nai-diffusion-4-curated">V4 Curated</option><option value="nai-diffusion-3">Anime V3</option><option value="nai-diffusion-furry-3">Furry V3</option></select><div class="ql-row"><div><label>画面尺寸预设</label><select id="ql-fast-nai-size-preset"><option value="832x1216">竖版 · 832 × 1216</option><option value="768x1344">长竖版 · 768 × 1344</option><option value="1024x1024">正方形 · 1024 × 1024</option><option value="1216x832">横版 · 1216 × 832</option><option value="1344x768">宽横版 · 1344 × 768</option></select><input id="ql-fast-nai-width" type="hidden"><input id="ql-fast-nai-height" type="hidden"></div></div><details class="ql-nai-advanced"><summary>高级生成设置（不常调整）</summary><div class="ql-row"><div><label>步数</label><input id="ql-fast-nai-steps" type="number" min="1" max="50"></div><div><label>CFG Scale</label><input id="ql-fast-nai-scale" type="number" min="1" max="20" step="0.5"></div><div><label>CFG Rescale</label><input id="ql-fast-nai-cfg-rescale" type="number" min="0" max="1" step="0.05"></div></div><p class="ql-muted">有些画师串作者会把 CFG Scale 开得比较高来加强构图/画风服从度，但 CFG 一高画面容易过饱和、发"糊"。Rescale 就是用来压一压这种过饱和的，CFG 开得越高越值得往上调一点；默认 0（不生效），常见可以先试 0.1～0.3，V5 模型本身对高 CFG 没那么敏感，不想用就留 0。</p><div class="ql-row"><div><label>采样器</label><select id="ql-fast-nai-sampler"><option value="k_euler_ancestral">Euler Ancestral</option><option value="k_euler">Euler</option><option value="k_dpmpp_2s_ancestral">DPM++ 2S Ancestral</option><option value="k_dpmpp_2m">DPM++ 2M</option><option value="k_dpmpp_sde">DPM++ SDE</option><option value="k_dpmpp_2m_sde">DPM++ 2M SDE</option><option value="ddim_v3">DDIM（仅 V3 模型）</option></select></div><div><label>调度器</label><select id="ql-fast-nai-scheduler"><option value="karras">Karras</option><option value="native">Native</option><option value="exponential">Exponential</option><option value="polyexponential">Polyexponential</option></select></div></div><div class="ql-row"><div><label for="ql-fast-nai-quality">质量标签</label><select id="ql-fast-nai-quality"><option value="standard">标准</option><option value="light">轻量（仅 V5）</option><option value="off">关闭</option></select></div><div><label for="ql-fast-nai-uc">Undesired Content</label><select id="ql-fast-nai-uc"><option value="0">Heavy</option><option value="1">Light</option><option value="2">Furry</option><option value="3">Human</option><option value="4">None</option></select></div></div><label for="ql-fast-nai-seed">固定 Seed（留空则随机）</label><input id="ql-fast-nai-seed" type="number" min="0" max="2147483647" placeholder="随机 Seed"><label class="ql-inline-check"><input id="ql-fast-nai-normalize" type="checkbox"> 归一化 Vibe 参考强度<b class="ql-check-state" id="ql-fast-nai-normalize-state"></b></label><p class="ql-muted">开启后会自动归一化 V4/V4.5 多条 Vibe 的强度；关闭则按每条参考的原始强度发送。</p><label class="ql-inline-check"><input id="ql-fast-nai-variety" type="checkbox"> Variety+（构图多样性增强）<b class="ql-check-state" id="ql-fast-nai-variety-state"></b></label><p class="ql-muted" id="ql-fast-nai-variety-hint">让模型在早期步数里先自由发挥构图，后段才套用负面词/CFG，画面更多样但负面提示词的管控会变弱。仅 V3/V4/V4.5 可用，V5 模型不支持，切到 V5 时这个开关会自动失效。</p></details><details class="ql-nai-advanced" id="ql-body-manga-details"><summary>正文 / 状态栏 V5 整页漫画（实验，仅 V5 模型可用）</summary><p class="ql-muted">开启后，正文和状态栏的配图会让主创作模型按 NovelAI V5 专属的多画格漫画格式来写（画格大小、位置自由排布，不是均匀网格）。这边需要先选一个目标世界书——拾帧会在里面自动维护一条叫「【拾帧】V5 整页漫画格式」的条目，内容和开关状态都跟下面的设置同步；没选世界书之前，光开这个开关没用（主创作模型学不到新格式，正文该怎么出图还是怎么出）。</p><label for="ql-body-manga-world">目标世界书（自动维护专属条目）</label><select id="ql-body-manga-world"><option value="">请选择世界书</option></select><label for="ql-body-manga-style">分镜风格</label><select id="ql-body-manga-style"></select><label class="ql-inline-check"><input id="ql-body-manga-on" type="checkbox"> 正文 / 状态栏 V5 整页漫画模式<b class="ql-check-state" id="ql-body-manga-on-state"></b></label><p class="ql-muted" id="ql-body-manga-hint">仅 V5 模型可用，切到 V4.5/V4/V3 时这个开关会自动失效（世界书条目也会跟着自动关闭）。开启后正文/状态栏生成会跳过画师串/角色名替换/负面词合并，提示词和负面完全交给主创作模型自己按格式写；如果它写出来的东西不照规范来、画格还是很均匀，可以去世界书编辑器里把这条条目挪到更靠前/深度更低的位置提高优先级。</p><p id="ql-body-manga-status" class="ql-muted" role="status"></p></details></div><p id="ql-status" class="ql-muted" role="status"></p></div>
</section>
<section class="ql-subpage" data-subpage-panel="workshop" hidden><div class="ql-card"><h3>拾帧工坊</h3><p class="ql-muted">基于 NovelAI 的图生图 / 局部重绘 / 重点修复。结果会存入影像缓存并记录来源关系。需要 NovelAI 后端；每次生成按官网规则消耗 Anlas。</p><label>选择来源</label><div id="ql-ws-sources" class="ql-ws-sources"></div><div class="ql-row"><button id="ql-ws-upload-btn" type="button" class="menu_button">上传本地图片</button></div><input id="ql-ws-upload" type="file" accept="image/*" hidden></div>
<div class="ql-card" id="ql-ws-stage" hidden><p id="ql-ws-size" class="ql-muted"></p><div class="ql-ws-canvas-wrap"><canvas id="ql-ws-base"></canvas><canvas id="ql-ws-mask"></canvas></div><div class="ql-ws-tools"><button type="button" class="menu_button is-selected" data-ws-tool="brush">画笔</button><button type="button" class="menu_button" data-ws-tool="eraser">橡皮</button><button type="button" class="menu_button" data-ws-tool="rect">矩形修复</button><button type="button" class="menu_button" id="ql-ws-undo" disabled>撤销</button><button type="button" class="menu_button" id="ql-ws-redo" disabled>重做</button><button type="button" class="menu_button" id="ql-ws-clear">清空涂色</button></div><label for="ql-ws-brush">笔刷大小：<span id="ql-ws-brush-out">24</span></label><input id="ql-ws-brush" type="range" min="6" max="120" step="2" value="24">
<label for="ql-ws-mode">模式</label><select id="ql-ws-mode"><option value="img2img">图生图（整图重绘）</option><option value="inpaint">局部重绘 / 重点修复（只重画涂色区域）</option></select><p id="ql-ws-mode-hint" class="ql-muted"></p>
<label for="ql-ws-prompt">提示词</label><textarea id="ql-ws-prompt" rows="4"></textarea><label for="ql-ws-negative">负面提示词</label><textarea id="ql-ws-negative" rows="2"></textarea>
<label for="ql-ws-strength">重绘强度 Strength：<span id="ql-ws-strength-out">0.7</span></label><input id="ql-ws-strength" type="range" min="0.01" max="0.99" step="0.01" value="0.7"><label for="ql-ws-noise">Noise：<span id="ql-ws-noise-out">0</span></label><input id="ql-ws-noise" type="range" min="0" max="0.99" step="0.01" value="0"><label for="ql-ws-seed">Seed（留空随机）</label><input id="ql-ws-seed" type="number" placeholder="随机"><label class="ql-ws-check"><input id="ql-ws-vibe" type="checkbox"> 带上取景区当前选中的 Vibe</label><label for="ql-ws-album">结果存放位置</label><select id="ql-ws-album"><option value="">影像缓存（默认）</option></select>
<div class="ql-row"><button id="ql-ws-run" type="button" class="menu_button">开始重绘</button></div><p id="ql-ws-status" class="ql-muted" role="status"></p><div id="ql-ws-result"></div></div></section>
</div>
<div class="ql-page" data-page-panel="library" role="tabpanel" hidden>
<nav class="ql-subtabs" role="tablist" aria-label="预设分区"><button type="button" class="ql-subtab active" data-subpage="artists" aria-selected="true">画师串</button><button type="button" class="ql-subtab" data-subpage="vibes" aria-selected="false">Vibe</button><button type="button" class="ql-subtab" data-subpage="bindings" aria-selected="false">预设</button><button type="button" class="ql-subtab" data-subpage="generic" aria-selected="false">通用词</button></nav>
<section class="ql-subpage active" data-subpage-panel="artists"><div class="ql-card"><h3>画师串编辑区</h3><p class="ql-muted">可从下方列表切换画师串编辑；保存时更新当前选中的组合，也可以新建组合。</p><div class="ql-row ql-artist-toolbar"><select id="ql-preset-edit-select" aria-label="画师串名称"><option value="">选择要编辑的画师串</option></select><button type="button" class="menu_button ql-artist-toolbar-button" id="ql-preset-new">新建</button><button type="button" class="menu_button ql-artist-toolbar-button" id="ql-migrate-toggle" aria-expanded="false">一键迁移</button></div><div id="ql-migrate-panel" hidden><p class="ql-muted">自动扫描智绘姬与柏宝绘在当前酒馆可读取的设置，只迁移画师串的正向/负向提示词，不迁移 Vibe、参考图或其他数据。已存在的画师串会自动跳过。</p><div class="ql-row ql-migrate-actions"><button id="ql-migrate-scan" class="menu_button">开始一键迁移</button><button id="ql-migrate-file-btn" class="menu_button">导入设置 JSON（备用）</button><input id="ql-migrate-file" type="file" accept=".json,.json5,.txt,application/json" hidden></div><div id="ql-migrate-preview" class="ql-muted" role="status">点击「开始一键迁移」自动扫描。</div><button id="ql-migrate-import" class="menu_button" disabled>导入预览结果</button><p class="ql-muted">仅迁移画师串；不会导入 Vibe。</p></div><div id="ql-preset-editor" hidden><input id="ql-preset-name" placeholder="组合名称"><label>正向画师串</label><textarea id="ql-preset-positive" placeholder="artist:xxx, style tags..."></textarea><label>负向画师串</label><textarea id="ql-preset-negative" placeholder="可选"></textarea><button id="ql-preset-save" class="menu_button">保存画师串组合</button></div><button type="button" id="ql-preset-batch-toggle" class="menu_button">批量编辑</button><div id="ql-presets-batch" hidden><div class="ql-row ql-library-tools ql-preset-bulk-tools"><button type="button" id="ql-preset-export" class="menu_button">导出所选</button><button type="button" id="ql-preset-bulk-delete" class="menu_button">删除所选</button><button type="button" id="ql-preset-select-all" class="menu_button">全部选择</button><button type="button" id="ql-preset-clear-all" class="menu_button">取消全选</button></div><p class="ql-muted">点击画师串卡片可多选；再次点击可取消。选好后再导出或删除。</p></div><details class="ql-custom-style-box"><summary>画师串列表 <span id="ql-presets-list-count" class="ql-muted"></span></summary><div id="ql-presets-list"></div></details></div></section><section class="ql-subpage" data-subpage-panel="vibes" hidden><nav class="ql-vsubtabs" role="tablist" aria-label="Vibe 分区"><button type="button" class="ql-vsubtab active" data-vsub="import" aria-selected="true">新建与导入</button><button type="button" class="ql-vsubtab" data-vsub="encode" aria-selected="false">Vibe 生成</button><button type="button" class="ql-vsubtab" data-vsub="edit" aria-selected="false">Vibe 编辑</button></nav><p id="ql-vibe-status" class="ql-muted" role="status"></p>
<div data-vsub-panel="import"><div class="ql-card"><h3>新建与导入</h3><p class="ql-muted">导入的每条 Vibe 都会先进入「Vibe 池」，分组只是引用池里的条目。旧版导出的分组文件、官网 .naiv4vibe / bundle 都可以导入。</p><div class="ql-row"><button id="ql-vibe-create-group" type="button" class="menu_button">＋ 新建空分组</button><button id="ql-vibe-pick" type="button" class="menu_button ql-secondary">选择 Vibe 文件</button></div><label for="ql-vibe-import-target">导入到</label><select id="ql-vibe-import-target"><option value="__new__">新建分组并引用</option></select><input id="ql-vibe-import-file" type="file" accept=".json,.json5,.txt,.naiv4vibe,.naiv4vibeBundle" hidden></div></div>
<div data-vsub-panel="encode" hidden><div class="ql-card"><h3>Vibe 生成（图片直接编码）</h3><p class="ql-muted">选一张图片，通过 NovelAI 官方编码接口得到 Vibe 编码并存入 Vibe 池。编码会消耗 Anlas；使用 NAI 官网 Key 或第三方 API 设置。编码对应所选模型，换模型生成时请用对应模型编码。</p><div class="ql-row"><button id="ql-vibe-encode-pick" type="button" class="menu_button">选择图片</button></div><input id="ql-vibe-encode-file" type="file" accept="image/*" hidden><div id="ql-vibe-encode-preview"></div><label for="ql-vibe-encode-name">名称</label><input id="ql-vibe-encode-name" placeholder="例如：柔和配色参考"><label for="ql-vibe-encode-model">编码模型</label><select id="ql-vibe-encode-model"></select><label for="ql-vibe-encode-info">Information Extracted：<span id="ql-vibe-encode-info-out">1.00</span></label><input id="ql-vibe-encode-info" type="range" min="0.01" max="1" step="0.01" value="1"><label for="ql-vibe-encode-strength">默认参考强度</label><input id="ql-vibe-encode-strength" type="number" min="0" max="1" step="0.05" value="0.6"><label for="ql-vibe-encode-target">编码后</label><select id="ql-vibe-encode-target"><option value="__pool__">仅放入 Vibe 池</option></select><div class="ql-row"><button id="ql-vibe-encode-run" type="button" class="menu_button">编码并加入 Vibe 池</button></div><p id="ql-vibe-encode-status" class="ql-muted" role="status">尚未选择图片。</p></div></div>
<div data-vsub-panel="edit" hidden><div class="ql-card ql-vibe-pool-fold"><details id="ql-vibe-pool-details"><summary><h3 style="display:inline">Vibe 池</h3> <span class="ql-muted" id="ql-vibe-pool-count"></span> <span class="ql-muted">· 点开管理 / 筛选</span></summary><div class="ql-row"><input id="ql-vibe-pool-filter" type="search" placeholder="按名称筛选"><button type="button" class="menu_button" id="ql-vibe-pool-dedupe">合并重复</button><button type="button" class="menu_button" id="ql-vibe-pool-batch-toggle">多选建组</button></div><div id="ql-vibe-pool-batch-bar" class="ql-row" hidden><span class="ql-muted" id="ql-vibe-pool-batch-count">已选 0 条</span><input id="ql-vibe-pool-batch-name" placeholder="新分组名称（留空自动命名）"><button type="button" class="menu_button ql-primary" id="ql-vibe-pool-batch-create">新建分组</button><select id="ql-vibe-pool-batch-target"><option value="">加入已有分组…</option></select><button type="button" class="menu_button" id="ql-vibe-pool-batch-addto">加入该分组</button></div><p class="ql-muted" id="ql-vibe-pool-dup-tip"></p><div id="ql-vibe-pool-list"></div></details></div><div class="ql-card"><h3>Vibe 分组</h3><input id="ql-vibe-group-filter" type="search" placeholder="搜索分组名，或分组里的 Vibe 名"><div id="ql-vibe-groups-list"></div></div></div></section>
<section class="ql-subpage" data-subpage-panel="bindings" hidden><div class="ql-card ql-combo-editor-card"><div class="ql-section-heading"><div><h3>组合编辑器</h3><p class="ql-muted">先给组合命名，再分别选择画师串与 Vibe。两项都可以留空。</p></div><span class="ql-section-index">01</span></div><button type="button" id="ql-combo-new" class="menu_button ql-combo-new-button">＋ 新建组合</button><div id="ql-combo-editor" hidden><label for="ql-combo-name">组合名称</label><input id="ql-combo-name" placeholder="例如：柔和画风 + 氛围参考"><div class="ql-row ql-combo-pair"><div><label for="ql-combo-artist">画师串</label><select id="ql-combo-artist"><option value="-1">不使用画师串</option></select></div><div><label for="ql-combo-vibe">Vibe</label><select id="ql-combo-vibe"><option value="-1">不使用 Vibe</option></select></div></div><div class="ql-row"><button id="ql-combo-save" class="menu_button ql-primary">保存组合</button><button type="button" id="ql-combo-cancel" class="menu_button">取消</button></div></div></div><div class="ql-card ql-combo-list-card"><details id="ql-combos-details"><summary><div class="ql-section-heading"><div><h3>已保存组合</h3><p class="ql-muted">默认收起，点开查看、编辑或删除。</p></div><span class="ql-section-index">02</span></div></summary><div id="ql-combos-list"></div></details></div><label for="ql-preset-scope">配置范围</label><select id="ql-preset-scope"><option value="global">通用设置</option><option value="character">当前角色设置</option></select><div class="ql-card ql-global-default-card" id="ql-global-default-card"><div class="ql-section-heading"><div><h3>通用预设</h3><p class="ql-muted">正文、状态栏、彩蛋各选一个组合和尺寸。角色卡没有单独绑定时用这里；状态栏、彩蛋不设就跟随正文。切换后自动保存。</p></div><span class="ql-section-index">03</span></div><div class="ql-kind-row"><h4>正文</h4><label for="ql-global-combo-display">组合</label><select id="ql-global-combo-display"><option value="-1">不使用预设</option></select><label for="ql-body-size">尺寸</label><select id="ql-body-size"></select></div><div class="ql-kind-row"><h4>状态栏</h4><label for="ql-sb-combo">组合</label><select id="ql-sb-combo"><option value="-1">跟随正文</option></select><label for="ql-sb-size">尺寸</label><select id="ql-sb-size"></select></div><div class="ql-kind-row"><h4>彩蛋</h4><label for="ql-egg-combo">组合</label><select id="ql-egg-combo"><option value="-1">跟随正文</option></select><label for="ql-egg-size">尺寸</label><select id="ql-egg-size"></select></div><div class="ql-kind-row"><h4>小手机</h4><label for="ql-phone-combo">组合</label><select id="ql-phone-combo"><option value="-1">跟随正文</option></select><label for="ql-phone-size">尺寸</label><select id="ql-phone-size"></select><button type="button" id="ql-phone-diagnose" class="menu_button" style="margin-left:6px;">诊断：扫描小手机照片</button><button type="button" id="ql-phone-locate" class="menu_button" style="margin-left:6px;">定位模式：点一下卡片</button><button type="button" id="ql-phone-find-prefix" class="menu_button" style="margin-left:6px;">找出改名字的正则</button><button type="button" id="ql-phone-class-watch" class="menu_button" style="margin-left:6px;">开启改名监控</button><button type="button" id="ql-phone-class-watch-result" class="menu_button" style="margin-left:6px;">查看改名监控结果</button><button type="button" id="ql-settings-size" class="menu_button" style="margin-left:6px;">诊断：设置体积在哪</button></div><p class="ql-muted">彩蛋怎么标记：让世界书把彩蛋输出成 image###[彩蛋]提示词###，开头的 [彩蛋] 会被拾帧识别并去掉，不会进提示词。</p><div hidden aria-hidden="true"><select id="ql-global-combo"><option value="-1">不使用预设</option></select></div><div class="ql-card ql-extra-neg-card"><div class="ql-section-heading"><div><h3>附加负面词</h3><p class="ql-muted">不管用哪个组合/画师串，提交生图时都会自动追加到负面词后面（已有的不重复）。适合写通用的，比如 heavy blush, full-face blush, blush stickers。</p></div></div><textarea id="ql-extra-neg" rows="2" placeholder="heavy blush, full-face blush, blush stickers"></textarea></div><div class="ql-card ql-timeout-card"><div class="ql-section-heading"><div><h3>生图超时</h3><p class="ql-muted">网络不好时，请求超过这个时间没返回就自动中止，不再一直转圈。生成中也可以随时点“停止”。</p></div></div><select id="ql-timeout"><option value="60">60 秒</option><option value="120">120 秒</option><option value="180">180 秒（默认）</option><option value="300">300 秒</option><option value="0">不限制</option></select></div></div><div class="ql-card ql-binding-default-card" id="ql-binding-default-card" hidden><div class="ql-section-heading"><div><h3>角色卡绑定</h3><p class="ql-muted">给某张角色卡单独指定正文、状态栏、彩蛋的组合和尺寸。没填的项目回退到上面的通用预设。</p></div><span class="ql-section-index">04</span></div><label>角色卡</label><select id="ql-bind-character"><option value="">选择角色卡</option></select><div class="ql-kind-row"><h4>正文</h4><label for="ql-bind-preset">组合</label><select id="ql-bind-preset"><option value="-1">跟随通用预设</option></select><label for="ql-bind-body-size">尺寸</label><select id="ql-bind-body-size"></select></div><div class="ql-kind-row"><h4>状态栏</h4><label for="ql-bind-sb-combo">组合</label><select id="ql-bind-sb-combo"><option value="-1">跟随通用预设</option></select><label for="ql-bind-sb-size">尺寸</label><select id="ql-bind-sb-size"></select></div><div class="ql-kind-row"><h4>彩蛋</h4><label for="ql-bind-egg-combo">组合</label><select id="ql-bind-egg-combo"><option value="-1">跟随通用预设</option></select><label for="ql-bind-egg-size">尺寸</label><select id="ql-bind-egg-size"></select></div><div class="ql-kind-row"><h4>小手机</h4><label for="ql-bind-phone-combo">组合</label><select id="ql-bind-phone-combo"><option value="-1">跟随通用预设</option></select><label for="ql-bind-phone-size">尺寸</label><select id="ql-bind-phone-size"></select></div><select id="ql-bind-vibe" hidden><option value="-1">组合内 Vibe 自动绑定</option></select><button id="ql-bind-save" class="menu_button">保存这张角色卡的绑定</button><div id="ql-bindings-list"></div></div></section>
<section class="ql-subpage" data-subpage-panel="generic" hidden><div class="ql-card"><h3>通用词自动注入</h3><p class="ql-muted">全局生效，不再区分角色卡。发图前由插件自动识别每个角色的性别（看词条里选的性别，没选就看外貌词里的 1girl / 1boy 等）。画面里全是男 → 只把你选好的男通用词在公共区写一遍；全是女同理；男女混合时，才分别写进各自角色的提示词。这样男通用词里放体型 / 骨相，角色词条里就只需要留发型发色和特殊标志。每一套词组都可以配一段负面，选中正面词时会自动把对应负面一起带上。「通用画面」默认常驻生效，不需要手动选择；留了多套时可以挑选用哪一套，也可以单独关掉。</p><div id="ql-gw-box"></div></div></section>
</div>
<div class="ql-page" data-page-panel="wordbank" role="tabpanel" hidden>
<nav class="ql-subtabs" role="tablist" aria-label="词库分区"><button type="button" class="ql-subtab active" data-subpage="prompt-library" aria-selected="true">提示词库</button><button type="button" class="ql-subtab" data-subpage="character-library" aria-selected="false">角色词库</button><button type="button" class="ql-subtab" data-subpage="work-library" aria-selected="false">作品库</button></nav>
<section class="ql-subpage active" data-subpage-panel="prompt-library"><div class="ql-card"><h3>提示词库</h3><p class="ql-muted">默认以小图网格浏览；点击某条才展开编辑区。</p><div id="ql-prompt-editor" hidden><section class="ql-library-prompt-field"><div class="ql-library-prompt-field-head"><label for="ql-library-prompt-en"><span class="ql-library-field-kicker">IMAGE PROMPT</span><span>画面提示词</span></label><button type="button" id="ql-library-prompt-copy" class="ql-library-copy-icon" aria-label="复制画面提示词" title="复制画面提示词"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button></div><textarea id="ql-library-prompt-en" placeholder="English prompt tags / description"></textarea></section><div class="ql-row"><input id="ql-prompt-name" placeholder="名称"><select id="ql-prompt-category"><option value="单人">单人</option><option value="双人">双人</option><option value="BG">BG</option><option value="BL">BL</option><option value="GL">GL</option><option value="其他">其他</option><option value="自定义">自定义分类…</option></select><input id="ql-prompt-category-custom" placeholder="输入自定义分类" hidden></div><label>自定义 Tag（用逗号、顿号、斜杠、空格或换行分隔）</label><textarea id="ql-library-prompt-zh" placeholder="例如：年上/暧昧，温柔 眼镜"></textarea><div class="ql-row ql-prompt-source-row"><label for="ql-prompt-source">来源</label><select id="ql-prompt-source"><option value="original">原创</option><option value="other">他人的</option></select></div><textarea id="ql-prompt-source-note" class="ql-prompt-source-note" placeholder="原帖链接，或作者/出处说明（方便以后找回原作者）" hidden></textarea><div class="ql-image-reference-editor"><label for="ql-library-image-file">预览图片</label><input id="ql-library-image-file" type="file" accept="image/*"><div id="ql-library-image-preview" class="ql-library-image-preview" data-image="" role="button" tabindex="0" aria-label="点击添加预览图片" title="点击此处选择图片"><span class="ql-muted">尚未添加预览图</span></div><button type="button" id="ql-library-image-clear" class="menu_button">移除预览图</button></div><div class="ql-row"><button id="ql-prompt-save" class="menu_button">保存提示词</button><button type="button" id="ql-prompt-cancel" class="menu_button">取消</button></div></div><button type="button" id="ql-prompt-add" class="menu_button ql-primary">＋ 添加提示词</button><div class="ql-row ql-library-tools ql-prompt-toolbar"><select id="ql-prompt-filter" aria-label="筛选提示词分类"><option value="">全部分类</option></select><button type="button" id="ql-library-edit-mode" class="menu_button">编辑模式</button><button type="button" id="ql-prompt-bulk-delete" class="menu_button">批量删除</button></div><p class="ql-muted" id="ql-library-edit-hint">提示词可按分类筛选；Tag 自由填写并自动拆分；应用后生成的图片会收录到对应图集。</p><div id="ql-prompts-list"></div></div></section>
<section class="ql-subpage" data-subpage-panel="character-library" hidden><div class="ql-card"><h3>角色词条库</h3><p class="ql-muted">选择角色卡管理对应的角色词条，或选择「用户外貌」保存自己的固定外貌词；用户外貌不绑定任何角色卡。</p><label for="ql-name-replace">正文 / 状态栏里的角色名处理（取决于你挂载的世界书是否输出角色名）</label><select id="ql-name-replace"><option value="off">关闭（世界书不输出角色名）</option><option value="inline">替换进主提示词</option><option value="characters">拆成 NAI 多角色提示词（V4 / V4.5 / V5，推荐）</option></select><label for="ql-missing-name-action">找不到角色名时</label><select id="ql-missing-name-action"><option value="ask">先弹窗询问（可去添加外貌）</option><option value="go">只提示，名字原样保留（不推荐）</option><option value="strip">去掉词库外的名字，继续生成（适合外貌世界书）</option></select><label for="ql-appearance-mode">已登记角色的「名字↔外貌」对应规则（不影响同人角色/纯 NPC 的写法）</label><select id="ql-appearance-mode"><option value="inject">拾帧注入（模型只写名字，外貌由拾帧固定注入，原来的写法）</option><option value="modelWrite">模型自写（不写名字，只写外貌，和原来"名单外有人设"的写法合并，不用判断是不是在词库里）</option></select><p class="ql-muted">这个开关需要世界书那边配合：去世界书编辑器里，给「名字外貌」「自检」这类条目的标题末尾分别加上「拾帧注入」和「模型自写」两个后缀（两套内容都写好、保持互斥），拾帧就会按这里选的模式自动打开对应那一条、关掉另一条——条目具体叫什么都行，只要标题带这个后缀、之后别再改标题。世界书里写 {{拾帧外貌参考}}，「模型自写」模式下会展开成「名字：外貌」清单，给模型抄。</p><p class="ql-muted" id="ql-appearance-mode-status" role="status"></p><label class="ql-check"><input type="checkbox" id="ql-nai-auto-coords"> 多角色自动站位（按角色出现顺序从左到右排开，默认关闭）</label><p class="ql-muted">只对 NAI V4 / V4.5 / V5 的多角色提示词生效，单人或不拆角色时不起作用。开启后第一个角色在最左、最后一个在最右：两人是左 / 右，三人是左 / 中 / 右。想让谁站左边，就让他在提示词里排在前面。</p><p class="ql-muted">名字可写 克劳德:1.2、(克劳德:1.2)、1.2::克劳德::、$克劳德$。；也可以写成括号组 (克劳德:1.2, 表情, 服装, source#动作)，括号里的其他词会跟着这个角色走。</p><p class="ql-muted">世界书里写 {{拾帧角色列表}}，发送给模型前会自动换成这里的角色名单（当前角色卡的词条、未绑定词条、用户外貌），让模型直接写名字、不再自己编外貌。</p><p class="ql-muted">外貌词里可以写「条件词」：[吐舌|tongue out]tongue piercing，意思是画面提示词里出现 tongue out 才会带上舌钉，没出现就丢掉。适合舌钉、被衣服遮住的纹身这类不常露出的特征，例如 [shirtless|lifted shirt|nude]stomach tattoo。触发词用 | 分隔，英文不区分大小写。</p><p class="ql-muted">反过来，触发词前加个感叹号就是「反向条件词」：[!hand focus|feet focus|close-up]long hair, amber eyes 意思是平时都带上这段，但画面提示词里出现 hand focus / feet focus / close-up 这类局部特写词时反而不带——适合把发色瞳色这类固定外貌词里"露脸才该写"的部分单独框出来，局部照/背影就不会强行塞一张脸进画面。</p><p class="ql-muted">词条名称可用 | 分隔多个别名，例如「克劳德|Cloud」。优先匹配当前角色卡绑定的词条，其次未绑定角色卡的词条，最后才是其他角色卡的词条。</p><div class="ql-card-sub"><button type="button" id="ql-diag-restore" class="menu_button">排查：正文图片为什么没挂回</button></div><label for="ql-character-card">选择角色卡或用户外貌</label><div class="ql-row"><select id="ql-character-card"><option value="">请选择角色卡</option></select><button type="button" id="ql-character-start" class="menu_button">开始编辑</button><button type="button" id="ql-character-view-all" class="menu_button">查看全部角色词条</button></div><div id="ql-character-editor" hidden><label for="ql-character-name">角色名称</label><input id="ql-character-name" placeholder="例如：克劳德|Cloud（| 分隔别名）"><label for="ql-character-gender">性别（用于自动注入男 / 女通用词）</label><select id="ql-character-gender"><option value="">自动识别（看外貌词里的 1girl / 1boy）</option><option value="female">女</option><option value="male">男</option></select><div class="ql-char-thumb-row"><img id="ql-char-thumb" alt="" hidden><div><button type="button" class="menu_button" id="ql-char-thumb-upload">上传词条头像</button><button type="button" class="menu_button" id="ql-char-thumb-clear" hidden>移除头像</button><input type="file" id="ql-char-thumb-file" accept="image/*" hidden><p class="ql-muted">词条头像只在这里给你看，记录“这套词跑出来长什么样”，不会进提示词，也不影响相册头像。</p></div></div><label for="ql-character-appearance">生图词 / 固定外貌词</label><textarea id="ql-character-appearance" placeholder="填写外貌、发色、瞳色等固定生图词（常驻不变的部分，服装放下面的服装库）"></textarea><div class="ql-outfit-library"><h4>服装库 <span class="ql-muted">（场景提示词里出现触发词才会追加，和上面的固定外貌词是分开管理的，增减不用去大段文字里找）</span></h4><div id="ql-outfit-list"></div><button type="button" class="menu_button" id="ql-outfit-add">＋ 新增服装</button></div><div class="ql-row"><button id="ql-character-save" class="menu_button">保存角色词条</button><button type="button" id="ql-character-cancel" class="menu_button">取消</button></div><div class="ql-card-sub ql-try-box"><label for="ql-try-scene">原地试画（不用先保存）</label><input id="ql-try-scene" value="upper body, looking at viewer, indoors, window, soft lighting" placeholder="试画用的场景/构图词"><label for="ql-try-config">试画配置</label><select id="ql-try-config"><option value="">跟随取景区当前配置</option><option value="custom">自己搭配（画师串 + Vibe）</option></select><div id="ql-try-custom" hidden><label for="ql-try-artist">画师串</label><select id="ql-try-artist"></select><label for="ql-try-vibe">Vibe 分组</label><select id="ql-try-vibe"></select></div><label for="ql-try-size">生成尺寸</label><select id="ql-try-size"><option value="">跟随当前尺寸</option></select><button type="button" id="ql-try-draw" class="menu_button">试画一张</button><p class="ql-muted" id="ql-try-status">用上面正在编辑的外貌词、性别和当前取景区的画师串/Vibe 出一张。走的和正文一样的注入流程（通用词、条件词都会生效），但不会存进底片。</p><img id="ql-try-img" alt="" hidden style="max-width:100%;border-radius:10px"><div class="ql-row" id="ql-try-actions" hidden><button type="button" class="menu_button" id="ql-try-save">存到底片</button><button type="button" class="menu_button" id="ql-try-avatar">设为词条头像</button></div></div></div><p class="ql-muted" id="ql-character-status" role="status"></p><div class="ql-row ql-library-tools"><button type="button" id="ql-character-export" class="menu_button">导出所选</button><button type="button" id="ql-character-bulk-delete" class="menu_button">批量删除</button></div><div id="ql-characters-list"></div></div></section>
<section class="ql-subpage" data-subpage-panel="work-library" hidden><div class="ql-card"><h3>作品库</h3><p class="ql-muted">给同人角色（原著人物、别人的二创角色等）准备的兜底表：正文里出现「角色名:1.2」这种没按世界书格式写的同人角色名时，角色词库里查不到才会来这里查，查到就换成标准 1.2::英文名(作品名):: 格式。优先级低于角色词库，不会覆盖你自己建的角色词条。按作品分开导入和删除，自用，不内置任何数据。</p><label for="ql-wl-import-text">批量导入（文本）</label><textarea id="ql-wl-import-text" rows="6" placeholder="一行一条，格式：中文名=英文名(作品名)&#10;例如：伏黑惠=fushiguro megumi(jujutsu kaisen)&#10;# 开头的行和空行会被跳过"></textarea><div class="ql-row"><button type="button" id="ql-wl-import-text-btn" class="menu_button">导入上面的文本</button><button type="button" id="ql-wl-import-file-btn" class="menu_button">导入 txt / json 文件</button><input id="ql-wl-import-file" type="file" accept=".txt,.json,text/plain,application/json" hidden></div><p class="ql-muted" id="ql-wl-import-status" role="status"></p><label for="ql-wl-filter">按作品筛选</label><select id="ql-wl-filter"><option value="">全部作品</option></select><div class="ql-row ql-library-tools"><input type="text" id="ql-wl-rename" placeholder="给上面选中的作品改个中文名，比如：排球少年!!"><button type="button" id="ql-wl-rename-save" class="menu_button">保存中文名</button></div><p class="ql-muted">批量导入进来的作品，分类名默认是你写的英文/罗马音原文；在上面筛选框选中某个作品后，这里改一次中文名，以后筛选列表和删除确认都会显示这个名字，不用每次都等我改代码。</p><div class="ql-row ql-library-tools"><button type="button" id="ql-wl-export" class="menu_button">导出所选作品</button><button type="button" id="ql-wl-delete-work" class="menu_button">删除所选作品</button></div><label for="ql-wl-search">搜索角色名</label><div class="ql-row"><input type="text" id="ql-wl-search" placeholder="搜中文名/英文名/作品名，支持跨作品筛选搜索"><button type="button" id="ql-wl-search-clear" class="menu_button">清空</button></div><div id="ql-wl-list"></div></div></section>
</div>
<div class="ql-page" data-page-panel="history" role="tabpanel" hidden><div class="ql-card"><h3>影像缓存</h3><p class="ql-muted">这里保存生成过的影像记录；点击缩略图可查看提示词、参考图与生成参数。</p><label for="ql-history-columns">每行影像数量</label><select id="ql-history-columns"><option value="1">1 张</option><option value="2">2 张</option><option value="3">3 张</option><option value="4">4 张</option><option value="5">5 张</option></select><label for="ql-history-kind">显示</label><select id="ql-history-kind"><option value="">全部</option><option value="normal">正文 / 状态栏</option><option value="egg">彩蛋</option></select><button type="button" class="ql-cache-footer-ball" id="ql-cache-footer-ball" aria-label="展开底片工具" aria-expanded="false" title="底片工具（可拖动）">⋮<span class="ql-cache-footer-ball-badge" data-ql-footer-ball-badge hidden>0</span></button><div id="ql-cache-footer" class="ql-cache-bulk-tools" hidden><div class="ql-cache-bar-row"><label class="ql-cache-select-all" hidden><input type="checkbox" data-ql-select-all disabled> 全选</label><span class="ql-cache-selected-count" data-ql-selected-count hidden>已选 0 张</span><button type="button" class="menu_button" data-ql-bulk-download disabled hidden>逐张下载</button><button type="button" class="menu_button" data-ql-bulk-delete disabled hidden>删除所选</button></div><div class="ql-cache-bar-row ql-cache-clear-row"><select id="ql-clear-range" aria-label="清理范围"><option value="0">清理全部</option><option value="1">清理 1 天前</option><option value="3">清理 3 天前</option><option value="7">清理 7 天前</option><option value="30">清理 30 天前</option></select><button type="button" class="menu_button" id="ql-clear">清理缓存</button><button type="button" class="menu_button" id="ql-clear-all" title="连正文里每个格子当前的图也一起清掉">彻底清空</button><button type="button" class="menu_button" id="ql-clear-keep-favorites" title="只留收藏到相册/图集里的照片，不管天数、不管当前格子，其余全部清掉">只留收藏，其余全清</button><button type="button" class="menu_button" id="ql-dedupe" title="完全一样的图只留一张">合并重复</button></div><div class="ql-cache-bar-row"><label for="ql-record-limit">自动保留</label><select id="ql-record-limit"><option value="300">最近 300 条</option><option value="500">最近 500 条</option><option value="800">最近 800 条</option><option value="1500">最近 1500 条</option><option value="0">不限制</option></select><span class="ql-muted">超出时自动清掉最旧的缓存</span></div><div class="ql-cache-bar-row"><button type="button" class="menu_button" id="ql-local-backup-restore">检查本地应急备份</button><span class="ql-muted" id="ql-local-backup-status"></span></div><p class="ql-muted ql-cache-bar-tip" id="ql-clear-tip"></p></div><div id="ql-history"></div></div></div>
<div class="ql-page" data-page-panel="albums" role="tabpanel" hidden><div class="ql-card ql-album-library-card"><div id="ql-character-albums"></div></div></div>
<div class="ql-page" data-page-panel="theater" role="tabpanel" hidden><div class="ql-card" id="ql-theater-compose"><h3>创作区</h3><p class="ql-muted">写下画面词或剧情词，让模型按当前预设、聊天上下文、角色卡和世界书写一段小剧场（标题 + 画面 + 聊天室），再用彩蛋的出图方式画出来（不注入体型/质量通用词）。满意后点「收入小剧场」。</p><div class="ql-row"><label for="ql-tc-mode">写入内容</label><select id="ql-tc-mode"><option value="scene">画面词（照我写的画面来）</option><option value="plot">剧情词（模型自己选画面）</option></select></div><div class="ql-row"><label for="ql-tc-style">画风</label><select id="ql-tc-style"><option value="egg">彩蛋 · Q 版（默认，不分镜）</option><option value="comic1">条漫 · 正常比例（单图不分镜）</option><option value="comic2">条漫 · 正常比例（双格分镜）</option><option value="comic4">条漫 · 正常比例（四格分镜）</option><option value="comicV5" id="ql-tc-style-v5-opt">条漫 · V5 整页漫画（大小格自由排布，仅 V5 模型可用）</option></select></div><div class="ql-row" id="ql-tc-manga-style-row" hidden><label for="ql-tc-manga-style">分镜风格</label><select id="ql-tc-manga-style"></select></div><textarea id="ql-tc-input" rows="4" placeholder="画面词：比如「乔把 Lucien 推开，手抵在他胸口，Q 版」；剧情词：比如「两人在厨房抢最后一块蛋糕」"></textarea><div class="ql-row"><label for="ql-tc-size">尺寸</label><select id="ql-tc-size"><option value="">跟随彩蛋/正文尺寸</option><option value="832x1216">竖版 · 832 × 1216</option><option value="768x1344">长竖版 · 768 × 1344</option><option value="1024x1024">正方形 · 1024 × 1024</option><option value="1216x832">横版 · 1216 × 832</option><option value="1344x768">宽横版 · 1344 × 768</option></select></div><div class="ql-row"><label for="ql-tc-combo">出图组合</label><select id="ql-tc-combo"></select></div><div class="ql-row"><button id="ql-tc-generate" type="button" class="menu_button ql-primary">生成小剧场</button></div><p id="ql-tc-status" class="ql-muted" role="status"></p><div id="ql-tc-result"></div></div><div class="ql-card"><h3>小剧场</h3><p class="ql-muted">收藏图片时（点正文图片的收藏按钮），如果这条消息带着彩蛋聊天室，会把当时的标题和对话内容一起存下来，重 Roll 掉之后还能在这里原样回看，不受正文重 Roll 影响。</p><div class="ql-row"><button type="button" class="menu_button" id="ql-egg-avatar-lib-btn">头像库</button></div><p class="ql-muted">点聊天室里任意一个头像，随时可以补传；在这里统一上传/替换的头像，聊天室里同名的头像会一起更新。</p><div id="ql-egg-avatar-lib" class="ql-egg-avatar-lib" hidden></div><div id="ql-theater-list"></div></div></div>
<div class="ql-page" data-page-panel="prompt-gallery" role="tabpanel" hidden><div class="ql-card ql-prompt-gallery-page-card"><h3 id="ql-prompt-gallery-title" class="ql-muted" hidden>提示词图集</h3><p class="ql-muted" id="ql-prompt-gallery-description" hidden></p><div id="ql-prompt-gallery-content"></div></div></div>
<div class="ql-page" data-page-panel="settings" role="tabpanel" hidden><details class="ql-card"><summary>插件运行状态</summary><p class="ql-muted">关闭后会暂停拾帧的状态栏扫描、正文标记自动触发和自动生图；已有影像、相册与设置会保留。</p><div class="ql-row"><button id="ql-plugin-toggle" class="menu_button ql-primary" type="button" aria-pressed="true">插件：已启用</button></div><label for="ql-update-auto" class="ql-check"><input type="checkbox" id="ql-update-auto"> 自动检测并拉取拾帧更新（只是把代码拉到硬盘上，拉完仍需刷新酒馆页面才会真正生效）</label><div class="ql-row"><button id="ql-update-check" type="button" class="menu_button">检查拾帧更新</button><button id="ql-update-pull" type="button" class="menu_button ql-primary" hidden>拉取最新版拾帧</button></div><p id="ql-update-status" class="ql-muted" role="status">尚未检查。</p></details><details class="ql-card"><summary>拾帧本地数据库</summary><p class="ql-muted">连接同一台手机上的拾帧素材库 App。只同步拾帧插件自己的设置、素材和图片原始字节，不读取酒馆其他角色卡、聊天记录或世界书。同步前请先打开 App 并保持在前台。</p><label for="ql-vault-url">本地数据库地址</label><input id="ql-vault-url" value="http://127.0.0.1:8765" autocomplete="off"><label for="ql-vault-token">配对令牌</label><input id="ql-vault-token" type="password" autocomplete="off" placeholder="从拾帧素材库 App 复制"><div class="ql-row"><button id="ql-vault-test" type="button" class="menu_button">测试数据库连接</button><button id="ql-vault-push" type="button" class="menu_button ql-primary">同步到本地数据库</button><button id="ql-vault-pull" type="button" class="menu_button">从本地数据库恢复</button></div><div class="ql-row"><button id="ql-vault-pull-selected" type="button" class="menu_button">拉取 App 里已标记的照片</button></div><p class="ql-muted">只拉回在 App 里勾选标记过的底片/角色相册照片，追加合并进当前拾帧数据，不会动现有的任何记录；已经拉过的照片会按照片编号自动跳过，不会重复导入。</p><p id="ql-vault-status" class="ql-muted" role="status"></p></details><details class="ql-card"><summary>文件备份与迁移</summary><p class="ql-muted">用于手动保存拾帧设置 JSON，或在不同酒馆实例间迁移。文件可能包含 API Key；请勿分享给他人。图片原文件由上面的本地数据库同步单独保存。</p><div class="ql-row"><button id="ql-export-all-data" type="button" class="menu_button">导出设置 JSON</button><button id="ql-import-all-data" type="button" class="menu_button">导入设置 JSON</button></div><input id="ql-import-all-file" type="file" accept=".json,application/json" hidden><p id="ql-export-all-status" class="ql-muted" role="status"></p></details><details class="ql-card"><summary>图片下载选项</summary><p class="ql-muted">可选择保存为 PNG 或 JPG。PNG 保留原始文件及其元数据；JPG 会重新编码图像，不保留原 PNG 的提示词与生成参数数据块。</p><label for="ql-download-format">下载文件格式</label><div class="ql-row ql-setting-control-row"><select id="ql-download-format"><option value="png">PNG（.png）</option><option value="jpg">JPG（.jpg）</option></select><button id="ql-png-download-save" type="button" class="menu_button ql-primary">保存下载格式</button></div><p id="ql-png-download-status" class="ql-muted" role="status"></p></details><details class="ql-card"><summary>放大图小互动（果冻）</summary><p class="ql-muted">在详情页点开放大图后，可以戳一戳、拖一拖、摇一摇图片，松手会 Q 弹地回去。纯装饰，默认关闭。放大图下方的「果冻」小面板可以随时快速切换这些选项，还能涂出「选区」，只让选中的地方动。</p><label for="ql-jelly-on">果冻</label><select id="ql-jelly-on"><option value="off">关闭</option><option value="on">开启</option></select><label for="ql-jelly-scope">范围</label><select id="ql-jelly-scope"><option value="local">局部：按到的一小块凹下去</option><option value="smudge">抹开：手指划过的地方被带着走，松手回弹</option><option value="whole">全屏：整张图一起弹</option></select><label>交互方式（可多选）</label><label class="ql-check"><input type="checkbox" id="ql-jelly-drag"> 拖动：按住拖拽拉伸，松手回弹</label><label class="ql-check"><input type="checkbox" id="ql-jelly-shake"> 摇晃手机：图片跟着晃，停了弹回</label><label class="ql-check"><input type="checkbox" id="ql-jelly-burst"> 点一下连晃：点一下图，自己连晃几下</label><div id="ql-burst-box"><label for="ql-burst-mode">连晃模式</label><select id="ql-burst-mode"><option value="wobble">摇晃（随机方向晃几下）</option><option value="press">点击反馈（按压回弹，重复几次）</option></select><label for="ql-burst-n">次数 <span id="ql-burst-n-v" class="ql-muted"></span></label><input id="ql-burst-n" type="range" min="1" max="10" step="1"><label for="ql-burst-power">幅度 <span id="ql-burst-power-v" class="ql-muted"></span></label><input id="ql-burst-power" type="range" min="20" max="200" step="5"><label class="ql-check"><input type="checkbox" id="ql-burst-decay"> 越晃越弱</label></div><p id="ql-jelly-shake-msg" class="ql-muted" role="status"></p><label for="ql-jelly-strength">弹性</label><select id="ql-jelly-strength"><option value="soft">软糯</option><option value="mid">Q弹</option><option value="bouncy">DUANG</option></select></details><details class="ql-card"><summary>悬浮球（小萌物）</summary><p class="ql-muted">屏幕边上放一个可拖动的小萌物，点一下直接打开拾帧；手机摇晃时它会摇头晃脑。默认关闭。</p><div id="ql-fb-settings"></div></details><details class="ql-card"><summary>影像美化设置</summary><p class="ql-muted">选择正文里「标题徽章 + 相册卡片 + 聊天室」这一整套的外观风格，三者绑在一起切换；保存后会应用到现有内容和新内容。</p><label for="ql-chat-album-style">影像风格</label><div class="ql-row ql-setting-control-row"><select id="ql-chat-album-style"><option value="follow">跟随界面风格（默认）</option><option value="pixel">像素掌机</option><option value="ccd">CCD 数码相机</option><option value="polaroid">拍立得手账</option><option value="scroll">简约书笺</option><option value="cyber">赛博像素</option><option value="win">经典桌面（Windows）</option><option value="news">复古报纸</option><option value="purikura">大头贴（Y2K）</option><option value="receipt">热敏小票</option><option value="comic">黑白漫画分镜卡</option><option value="player">观影放映厅（一起看）</option><option value="wuxia">江湖武侠</option><option value="classic">经典相册（白边留白）</option><option value="film">胶片相册（深色边框）</option><option value="soft">柔和卡片（圆角浅色）</option></select><button id="ql-chat-album-style-save" type="button" class="menu_button">应用影像风格</button></div><p id="ql-chat-album-style-status" class="ql-muted" role="status"></p><p class="ql-muted">目前「黑白漫画分镜卡」「拍立得手账」「观影放映厅」「江湖武侠」四套标题 / 相册卡片 / 聊天室三部分配套齐全；其余风格暂时只有标题和相册卡片换了皮，聊天室会先退到跟随主题色的默认配色，想要配套可以在下面新建一套自定义影像风格。</p><details class="ql-custom-style-box"><summary>✦ 新建 / 管理自定义影像风格</summary><label for="ql-ca-pick">选择要编辑的影像风格</label><select id="ql-ca-pick"><option value="">＋ 新建影像风格</option></select><label for="ql-ca-name">风格名称</label><input id="ql-ca-name" type="text" maxlength="24" placeholder="给这套影像风格起个名字"><label for="ql-ca-css">影像美化 CSS（含说明的骨架，覆盖标题 / 相册 / 聊天室三部分）</label><textarea id="ql-ca-css" rows="12" spellcheck="false"></textarea><div class="ql-row"><button id="ql-ca-skeleton" type="button" class="menu_button">插入骨架</button><button id="ql-ca-save" type="button" class="menu_button">保存并应用</button><button id="ql-ca-delete" type="button" class="menu_button">删除</button></div><div class="ql-row"><button id="ql-ca-export" type="button" class="menu_button">导出 JSON</button><button id="ql-ca-export-ai" type="button" class="menu_button">导出给 AI（含说明）</button><button id="ql-ca-import" type="button" class="menu_button">导入 JSON / CSS</button><input id="ql-ca-file" type="file" accept=".json,.css,application/json,text/css" hidden></div><p id="ql-ca-status" class="ql-muted" role="status"></p></details></details><details class="ql-card"><summary>外观与配色</summary><p class="ql-muted">拾帧使用独立配色与字体，不跟随酒馆主题设置；可选择低饱和配色或自选点缀色。</p><label for="ql-ui-style">界面风格</label><div class="ql-row ql-setting-control-row"><select id="ql-ui-style"><option value="default">柔和（默认）</option><option value="pixel">像素掌机</option><option value="ccd">CCD 数码相机</option><option value="polaroid">拍立得手账</option><option value="scroll">简约书笺</option><option value="cyber">赛博像素</option><option value="win">经典桌面（Windows）</option><option value="crab">小螃蟹（沙滩）</option><option value="cat">小黑猫（月夜）</option><option value="news">复古报纸</option><option value="purikura">大头贴（Y2K）</option><option value="receipt">热敏小票</option><option value="comic">黑白漫画分镜</option></select></div><details class="ql-custom-style-box"><summary>✦ 新建 / 管理自定义风格</summary><label for="ql-cs-pick">选择要编辑的风格</label><select id="ql-cs-pick"><option value="">＋ 新建风格</option></select><label for="ql-cs-name">风格名称</label><input id="ql-cs-name" type="text" maxlength="24" placeholder="给风格起个名字"><label for="ql-cs-css">风格 CSS（含变量说明的骨架）</label><textarea id="ql-cs-css" rows="14" spellcheck="false"></textarea><div class="ql-row"><button id="ql-cs-skeleton" type="button" class="menu_button">插入骨架</button><button id="ql-cs-save" type="button" class="menu_button">保存并应用</button><button id="ql-cs-delete" type="button" class="menu_button">删除</button></div><div class="ql-row"><button id="ql-cs-export" type="button" class="menu_button">导出 JSON</button><button id="ql-cs-export-ai" type="button" class="menu_button">导出给 AI（含说明）</button><button id="ql-cs-import" type="button" class="menu_button">导入 JSON / CSS</button><input id="ql-cs-file" type="file" accept=".json,.css,application/json,text/css" hidden></div><p id="ql-cs-status" class="ql-muted" role="status"></p></details><p class="ql-muted">风格改变设置面板、放大弹窗和详情页的外观；每套风格自带点缀色，在下方配色里选别的配色或「自选颜色」就会换成它。</p><label for="ql-ui-tint">背景染色强度 <span id="ql-ui-tint-value" class="ql-muted"></span></label><input id="ql-ui-tint" type="range" min="0" max="24" step="1"><p class="ql-muted">把点缀色轻轻染进背景；0 为不染色，数值越大颜色越明显（只在选了别的配色或自选颜色时有效）。</p><label for="ql-theme-color">点缀色（拖动色环，或用下面三个滑条）</label><div class="ql-row ql-setting-control-row"><select id="ql-theme-preset" hidden><option value="mist">雾灰蓝（默认独立主题）</option><option value="sage">鼠尾草绿</option><option value="lavender">灰紫</option><option value="oat">燕麦奶茶</option><option value="custom">自选颜色</option></select><button id="ql-theme-apply" type="button" class="menu_button">应用配色</button><button id="ql-theme-reset" type="button" class="menu_button">恢复默认</button></div><div id="ql-custom-color-row"><div class="ql-color-picker-row"><input id="ql-theme-color" type="color" value="#9aaec2" aria-label="自选点缀色"><span id="ql-theme-color-value">#9AAEC2</span></div><div class="ql-hsl-row"><label for="ql-hsl-h">色相</label><input id="ql-hsl-h" class="ql-hsl-hue" type="range" min="0" max="360" step="1"><label for="ql-hsl-s">饱和度</label><input id="ql-hsl-s" class="ql-hsl-sat" type="range" min="0" max="100" step="1"><label for="ql-hsl-l">明度</label><input id="ql-hsl-l" class="ql-hsl-lum" type="range" min="15" max="85" step="1"></div><p class="ql-muted">只调整拾帧界面的点缀色，卡片和图片周围保持浅色底，不会把相框变成深色。</p></div><p id="ql-theme-status" class="ql-muted" role="status"></p></details><details class="ql-card"><summary>接口连接设置</summary><nav class="ql-subtabs" role="tablist" aria-label="接口类型"><button type="button" class="ql-subtab active" data-subpage="conn-nai-official" aria-selected="true">NAI 官网</button><button type="button" class="ql-subtab" data-subpage="conn-nai-third" aria-selected="false">NAI 第三方</button></nav><section class="ql-subpage active" data-subpage-panel="conn-nai-official"><p class="ql-muted">官网模式使用 NovelAI 官方 API，Key 仅保存在当前酒馆扩展设置中。</p><label for="ql-nai-key">NovelAI 官网 Key</label><input id="ql-nai-key" type="password" autocomplete="off" placeholder="NovelAI Persistent API Token"><button id="ql-save-nai" class="menu_button ql-primary">保存 NAI 官网连接</button><button id="ql-nai-sub-check" type="button" class="menu_button">查询账号信息（到期/点数/额度）</button><div id="ql-nai-sub-info" class="ql-muted" role="status"></div></section><section class="ql-subpage" data-subpage-panel="conn-nai-third" hidden><p class="ql-muted">第三方 NAI 兼容服务需要填写服务商提供的地址与 Key。</p><label for="ql-nai-third-profile">已保存的 Key（选一个直接切换）</label><div class="ql-row ql-setting-control-row"><select id="ql-nai-third-profile"><option value="">（不使用列表，手动填写下面）</option></select><button id="ql-nai-third-profile-delete" type="button" class="menu_button">删除此 Key</button></div><label for="ql-nai-third-endpoint">第三方 API 地址</label><input id="ql-nai-third-endpoint" placeholder="https://服务商地址"><label for="ql-nai-third-key">第三方 API Key</label><input id="ql-nai-third-key" type="password" autocomplete="off" placeholder="服务商提供的 Key"><div class="ql-row"><button id="ql-save-nai-third" class="menu_button ql-primary">保存 NAI 第三方连接</button><button id="ql-nai-third-profile-add" type="button" class="menu_button">存为新 Key（可随时切换）</button></div><p id="ql-nai-third-profile-status" class="ql-muted" role="status"></p></section><div hidden><input id="ql-endpoint"><input id="ql-key"><input id="ql-gpt-endpoint"><input id="ql-gpt-key"></div></details><details class="ql-card"><summary>API 配置</summary><p class="ql-muted">这里统一管理拾帧的文本模型连接，取景区中文转 Tag 与小剧场剧情生成共用同一套 API。可跟随酒馆主 API，也可填写独立 API；世界书、预设条目与系统提示词设置仍用于画面 Tag 转换。</p><label for="ql-llm-tag-mode">使用哪个LLM</label><select id="ql-llm-tag-mode"><option value="main">跟随酒馆主API（默认）</option><option value="custom">使用独立配置</option></select><div id="ql-llm-tag-custom-box" hidden><label for="ql-llm-tag-url">API 地址</label><input id="ql-llm-tag-url" placeholder="https://你的中转/反代地址"><label for="ql-llm-tag-key">API Key</label><input id="ql-llm-tag-key" type="password" autocomplete="off" placeholder="API Key"><label for="ql-llm-tag-model">模型名</label><div class="ql-row"><input id="ql-llm-tag-model" list="ql-llm-tag-model-list" placeholder="例如 gpt-4o-mini，或点右边拉取"><button id="ql-llm-tag-fetch-models" type="button" class="menu_button">拉取模型列表</button></div><datalist id="ql-llm-tag-model-list"></datalist><p id="ql-llm-tag-model-status" class="ql-muted" role="status"></p><label for="ql-llm-tag-temp">温度</label><input id="ql-llm-tag-temp" type="number" min="0" max="2" step="0.1"></div><label class="ql-check"><input type="checkbox" id="ql-llm-tag-wi-on"> 转换时参考世界书设定（自动跟随当前角色卡绑定的世界书，按关键词触发/常驻规则读取，不是整本塞入）</label><p class="ql-muted">读到的条目会作为参考资料交给LLM，帮它贴近正文里角色的外貌、服饰等设定。点下面的按钮可以直接看到当前绑定的世界书都有哪些条目，取消勾选自检清单、彩蛋解析格式这类跟画面无关的条目就行，不用自己跑去世界书里抄名字。</p><div class="ql-row"><button id="ql-llm-tag-wi-refresh" type="button" class="menu_button">刷新世界书条目列表</button><span id="ql-llm-tag-wi-refresh-status" class="ql-muted"></span></div><div id="ql-llm-tag-wi-entries" class="ql-wi-entries-box"></div><p class="ql-muted"><strong>借用预设条目</strong>：从酒馆当前预设（聊天补全）里挑几条文字条目，转换时拼在提示词最前面，借用它的文风规范和内容限制；不勾选就不借用。预设里的字数、状态栏、思维链之类的条目别勾，会干扰「只输出一行 tag」。</p><div class="ql-row"><button id="ql-llm-tag-preset-refresh" type="button" class="menu_button">读取当前预设条目</button><span id="ql-llm-tag-preset-status" class="ql-muted"></span></div><div id="ql-llm-tag-preset-entries" class="ql-wi-entries-box"></div><label for="ql-llm-tag-sys">自定义系统提示词（可留空，追加在内置转换规则后面）</label><textarea id="ql-llm-tag-sys" placeholder="留空则只用内置的转换规则；这里填的内容会追加在后面"></textarea><div class="ql-row"><button id="ql-llm-tag-save" type="button" class="menu_button ql-primary">保存 API 配置</button></div><p id="ql-llm-tag-settings-status" class="ql-muted" role="status"></p></details><div hidden><select id="ql-provider"><option value="novelai">NovelAI 官网</option><option value="novelai-thirdparty">NovelAI 第三方</option></select><input id="ql-model"><select id="ql-size"><option value="auto">auto</option><option>1024x1024</option><option>1536x1024</option><option>1024x1536</option><option>2048x2048</option><option>2048x1152</option><option>3840x2160</option><option>2160x3840</option></select><select id="ql-quality"><option>low</option><option>medium</option><option>high</option></select><input id="ql-nai-model"><input id="ql-nai-steps"><input id="ql-nai-scale"><input id="ql-nai-cfg-rescale"><input id="ql-nai-width" type="hidden"><input id="ql-nai-height" type="hidden"><select id="ql-nai-sampler"><option value="k_euler_ancestral">Euler Ancestral</option><option value="k_euler">Euler</option><option value="k_dpmpp_2s_ancestral">DPM++ 2S Ancestral</option><option value="k_dpmpp_2m">DPM++ 2M</option><option value="k_dpmpp_sde">DPM++ SDE</option><option value="k_dpmpp_2m_sde">DPM++ 2M SDE</option><option value="ddim_v3">DDIM（仅 V3 模型）</option></select><select id="ql-nai-scheduler"><option value="karras">Karras</option><option value="native">Native</option><option value="exponential">Exponential</option><option value="polyexponential">Polyexponential</option></select><input id="ql-nai-normalize" type="checkbox"><input id="ql-nai-variety" type="checkbox"><input id="ql-nai-quality"><input id="ql-nai-uc"><input id="ql-nai-seed"><div id="ql-openai-settings" hidden></div><div id="ql-nai-settings" hidden></div></div></div>
</section></div>`;}

function syncFastControls(){if(!$('#ql-fast-provider'))return;$('#ql-provider').value=$('#ql-fast-provider').value;$('#ql-model').value=$('#ql-fast-model').value;$('#ql-size').value=$('#ql-fast-size').value;$('#ql-quality').value=$('#ql-fast-quality').value;$('#ql-nai-model').value=$('#ql-fast-nai-model').value;$('#ql-nai-steps').value=$('#ql-fast-nai-steps').value;$('#ql-nai-scale').value=$('#ql-fast-nai-scale').value;$('#ql-nai-cfg-rescale').value=$('#ql-fast-nai-cfg-rescale').value;const dims=String($('#ql-fast-nai-size-preset').value||'832x1216').split('x').map(Number);$('#ql-fast-nai-width').value=dims[0]||832;$('#ql-fast-nai-height').value=dims[1]||1216;$('#ql-nai-width').value=$('#ql-fast-nai-width').value;$('#ql-nai-height').value=$('#ql-fast-nai-height').value;$('#ql-nai-sampler').value=$('#ql-fast-nai-sampler').value;$('#ql-nai-scheduler').value=$('#ql-fast-nai-scheduler').value;$('#ql-nai-normalize').checked=$('#ql-fast-nai-normalize').checked;$('#ql-nai-variety').checked=$('#ql-fast-nai-variety').checked&&!/^nai-diffusion-5-/i.test($('#ql-fast-nai-model').value);$('#ql-nai-quality').value=$('#ql-fast-nai-quality').value;$('#ql-nai-uc').value=$('#ql-fast-nai-uc').value;$('#ql-nai-seed').value=$('#ql-fast-nai-seed').value;}
// ===== NAI 生成参数按模型分别记忆（步数/CFG/采样器/调度器/质量标签/UC，不含宽高尺寸）=====
// 数据：s.naiModelParams={[模型id]:{steps,scale,sampler,scheduler,qualityMode,ucPreset}}；切换模型时自动存旧的、取/建新的一套。
// 普通原生 checkbox 在用户的浏览器/美化皮肤下有时候勾选前后看不出区别（和之前"所有勾勾转了90度"同类的环境问题），
// 干脆额外加一行文字状态，不依赖 checkbox 的视觉样式。
function qlPaintCheckState(inputId,stateId){const cb=$('#'+inputId),b=$('#'+stateId);if(!cb||!b)return;b.textContent=cb.checked?'　✓ 已开启':'　已关闭';b.classList.toggle('is-on',cb.checked);}
function qlNaiModelFamilyDefaults(modelId){
 const id=String(modelId||'');
 if(/^nai-diffusion-5-/i.test(id))return {steps:28,scale:4,cfgRescale:0,sampler:'k_euler_ancestral',scheduler:'karras',qualityMode:'standard',ucPreset:3};
 if(/^nai-diffusion-3/i.test(id)||/furry-3/i.test(id))return {steps:28,scale:6,cfgRescale:0,sampler:'k_euler_ancestral',scheduler:'karras',qualityMode:'standard',ucPreset:0};
 return {steps:28,scale:5,cfgRescale:0,sampler:'k_euler_ancestral',scheduler:'karras',qualityMode:'standard',ucPreset:3}; // V4 / V4.5
}
function qlReadNaiPanelParams(){
 return {
  steps:Number($('#ql-fast-nai-steps').value)||28,
  scale:Number($('#ql-fast-nai-scale').value)||5,
  cfgRescale:Math.max(0,Math.min(1,Number($('#ql-fast-nai-cfg-rescale').value)||0)),
  sampler:$('#ql-fast-nai-sampler').value||'k_euler_ancestral',
  scheduler:$('#ql-fast-nai-scheduler').value||'karras',
  qualityMode:$('#ql-fast-nai-quality').value||'standard',
  ucPreset:Number($('#ql-fast-nai-uc').value)||0
 };
}
function qlWriteNaiPanelParams(p){
 $('#ql-fast-nai-steps').value=p.steps;$('#ql-fast-nai-scale').value=p.scale;$('#ql-fast-nai-cfg-rescale').value=p.cfgRescale??0;$('#ql-fast-nai-sampler').value=p.sampler;$('#ql-fast-nai-scheduler').value=p.scheduler;$('#ql-fast-nai-quality').value=p.qualityMode;$('#ql-fast-nai-uc').value=String(p.ucPreset);
 $('#ql-nai-steps').value=p.steps;$('#ql-nai-scale').value=p.scale;$('#ql-nai-cfg-rescale').value=p.cfgRescale??0;$('#ql-nai-sampler').value=p.sampler;$('#ql-nai-scheduler').value=p.scheduler;$('#ql-nai-quality').value=p.qualityMode;$('#ql-nai-uc').value=String(p.ucPreset);
}
function qlSaveNaiModelParams(s,modelId){
 if(!modelId)return;
 if(!s.naiModelParams||typeof s.naiModelParams!=='object')s.naiModelParams={};
 s.naiModelParams[modelId]=qlReadNaiPanelParams();
}
function qlApplyNaiModelParams(s,modelId){
 if(!s.naiModelParams||typeof s.naiModelParams!=='object')s.naiModelParams={};
 let p=s.naiModelParams[modelId];
 if(!p){p=qlNaiModelFamilyDefaults(modelId);s.naiModelParams[modelId]=p;}
 qlWriteNaiPanelParams(p);
 s.naiSteps=p.steps;s.naiScale=p.scale;s.naiCfgRescale=p.cfgRescale??0;s.naiSampler=p.sampler;s.naiScheduler=p.scheduler;s.naiQualityMode=p.qualityMode;s.naiUcPreset=p.ucPreset;
}
function syncViewfinderSizeToConfig(){const preset=$('#ql-fast-nai-size-preset');if(!preset)return;const dims=String(preset.value||'').split('x').map(Number);if(dims.length!==2||!dims.every(n=>Number.isFinite(n)&&n>0))return;const c=cfg();c.naiWidth=dims[0];c.naiHeight=dims[1];$('#ql-fast-nai-width').value=String(dims[0]);$('#ql-fast-nai-height').value=String(dims[1]);$('#ql-nai-width').value=String(dims[0]);$('#ql-nai-height').value=String(dims[1]);save();}
function read(){syncFastControls();const s=cfg();s.provider=$('#ql-provider').value;s.endpoint=$('#ql-endpoint').value.trim().replace(/\/$/,'');s.apiKey=$('#ql-key').value.trim();s.model=$('#ql-model').value.trim()||'gpt-image-1';s.size=$('#ql-size').value;s.quality=$('#ql-quality').value;s.naiModel=$('#ql-nai-model').value.trim()||'nai-diffusion-4-5-full';s.naiSteps=Number($('#ql-nai-steps').value)||28;s.naiScale=Number($('#ql-nai-scale').value)||5;s.naiCfgRescale=Math.max(0,Math.min(1,Number($('#ql-nai-cfg-rescale').value)||0));s.naiWidth=Number($('#ql-nai-width').value)||832;s.naiHeight=Number($('#ql-nai-height').value)||1216;s.naiSampler=$('#ql-nai-sampler').value;s.naiScheduler=$('#ql-nai-scheduler').value;s.naiNormalizeVibeStrengths=$('#ql-nai-normalize').checked;s.naiVariety=$('#ql-nai-variety').checked;s.naiQualityMode=$('#ql-nai-quality').value;s.naiUcPreset=Number($('#ql-nai-uc').value);s.naiSeed=$('#ql-nai-seed').value.trim()===''?-1:Number($('#ql-nai-seed').value);s.prompt=$('#ql-prompt').value;save();}
function status(t){$('#ql-status').textContent=t;}
// 2026-12-26：之前这里不管总数多少，一次性把筛选出来的记录全部拼进一个大 innerHTML 塞进 DOM——
// 记录一多（实测两千多条）就是一次性创建两千多个 <article>/<img>，手机浏览器内存本来就紧张，
// 这一下子基本是把崩溃摁到头上。现在改成分页：默认只渲染最近一批，剩下的点「显示更多」再加载，
// 不想等 settings.json 瘦身的效果，这个改动本身就能先把"点一下清理/生成就崩"的概率降下来。
let qlHistoryVisibleCount=120;
function history(){
 const host=$('#ql-history');if(!host)return;
 const s=cfg(),records=s.records||[],cols=Math.max(1,Math.min(5,Number(s.historyColumns)||3));
 const uidSnap=records.map(qlUidOf);
 const settings=$('#ql-history-columns');
 if(settings){settings.value=String(cols);settings.onchange=()=>{s.historyColumns=Math.max(1,Math.min(5,Number(settings.value)||3));save();history();};}
 host.style.setProperty('--ql-history-columns',String(cols));
 const kindFilter=$('#ql-history-kind'),kindValue=String(s.historyKindFilter||'');
 if(kindFilter){kindFilter.value=kindValue;kindFilter.onchange=()=>{s.historyKindFilter=kindFilter.value||'';qlHistoryVisibleCount=120;save();history();};}
 // 提示词图集专属照片仍保存在设置数据中，但不重复显示在「底片」缓存页。
 const normalizePromptForAlbum=value=>String(value||'').trim().replace(/[\s,，、/／|;；·]+/gu,' ').toLowerCase();
 const promptEntries=Array.isArray(s.prompts)?s.prompts.filter(item=>item&&item.id):[];
 const visibleRecords=records.map((record,index)=>({...record,_cacheIndex:index})).filter(record=>{
  if(!record?.dataUrl||record.albumCharacterName)return false;
  if(record.collection==='character-album'||record.collection==='prompt-gallery')return false;
  if(isPromptGalleryRecord(record,s))return false;
  if(!kindValue)return true;
  const isEgg=/^\s*[\[【]\s*彩蛋/.test(String(record.basePrompt||''));
  return kindValue==='egg'?isEgg:!isEgg;
 });
 // 按时间倒序排好后只切「当前展示数量」这一段渲染进 DOM；剩下的留到点「显示更多」再加进来，
 // 不然记录一多，一次性塞几千个 <article> 进 innerHTML 就是在赌手机浏览器的内存。
 const sortedVisible=visibleRecords.slice().sort((a,b)=>(b.at||0)-(a.at||0));
 const shownRecords=sortedVisible.slice(0,qlHistoryVisibleCount);
 const remaining=sortedVisible.length-shownRecords.length;
 host.innerHTML=(shownRecords.length?'<div class="ql-cache-grid" data-columns="'+cols+'">'+shownRecords.map(record=>{const egg=/^\s*[\[【]\s*彩蛋/.test(String(record.basePrompt||'')),kindLabel=egg?'彩蛋':record.source==='statusbar'?'状态栏':'',when=record.at?new Date(record.at).toLocaleString():'';return '<article class="ql-cache-tile" title="'+esc(when)+'"><button type="button" class="ql-cache-image" data-ql-detail="'+record._cacheIndex+'" aria-label="查看影像详情"><img loading="lazy" src="'+esc(record.thumb||record.dataUrl||'')+'" alt="影像记录">'+(kindLabel?'<span class="ql-cache-kind">'+kindLabel+'</span>':'')+'</button>'+(record.theaterHidden?'<button type="button" class="ql-cache-favorite ql-theater-restore" data-ql-restore-theater="'+record._cacheIndex+'" title="恢复到原小剧场组" aria-label="恢复到原小剧场组">↶</button>':'')+'</article>';}).join('')+'</div>'+(remaining>0?'<div class="ql-row" style="justify-content:center;margin-top:8px;"><button type="button" class="menu_button" data-ql-history-more>显示更多（还有 '+remaining+' 张）</button></div>':''):'<p class="ql-muted">暂无底片缓存影像。应用词笺生成的照片会单独保存在对应图集中。</p>');
 qlPatchMissingThumbs(host,shownRecords,'data-ql-detail');
 const historyMoreBtn=host.querySelector('[data-ql-history-more]');
 if(historyMoreBtn)historyMoreBtn.onclick=()=>{qlHistoryVisibleCount+=120;history();};
 const albums=$('#ql-character-albums'),cacheView=host,viewTabs=document.querySelectorAll('[data-album-view]');
 const renderAlbums=()=>{
  if(!albums)return;
  const settings=cfg();if(!settings.albumNames||typeof settings.albumNames!=='object'||Array.isArray(settings.albumNames))settings.albumNames={};
  const uidSnap=(settings.records||[]).map(qlUidOf);
  const favorites=(settings.records||[]).map((record,index)=>({...record,_cacheIndex:index})).filter(record=>record.albumCharacterName&&record.dataUrl&&record.collection!=='prompt-gallery'&&record.collection!=='cache');
  // 同一个角色的收藏可能被记成不同的键（序号 / 空 / 名字），新开聊天后角色序号或 ID 变了就会拆成两个相册。
  // 渲染前统一成“角色卡序号”：名字能唯一对上某张角色卡就用它的序号，并把旧键的相册名/封面搬过去。
  {const chars=getCharacterCards();let changed=false;
   const canon=r=>{const name=String(r.albumCharacterName||'').trim(),raw=String(r.albumCharacterKey??'').trim();if(!name||raw==='__user__')return raw;const hits=[];chars.forEach((ch,i)=>{if(String(ch?.name||'').trim()===name)hits.push(i);});if(hits.length!==1)return raw;const k=String(hits[0]);return k;};
   for(const r of settings.records||[]){if(!r||!r.albumCharacterName||!r.dataUrl||r.collection==='prompt-gallery'||r.collection==='cache')continue;
    const old=String(r.albumCharacterKey??'').trim(),k=canon(r);
    if(k&&k!==old&&old!==''){const oldName=settings.albumNames?.[old];if(oldName&&!settings.albumNames[k])settings.albumNames[k]=oldName;const oc=settings.albumCovers?.[old];if(oc&&!settings.albumCovers[k])settings.albumCovers[k]=oc;}
    if(k&&k!==old){r.albumCharacterKey=k;changed=true;}}
   if(changed){try{save();}catch{}}
   for(const record of favorites){const live=settings.records[record._cacheIndex];if(live&&live.albumCharacterKey!=null)record.albumCharacterKey=live.albumCharacterKey;}}
  const groups=new Map();
  for(const record of favorites){const key=String(record.albumCharacterKey||record.albumCharacterName||'current');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(record);}
  for(const key of Object.keys(settings.albumNames))if(!groups.has(key))groups.set(key,[]);
  const titleFor=(key,items)=>String(settings.albumNames[key]||items[0]?.albumCharacterName||'当前角色').trim()||'未命名相册';
  const imageTile=(record,index)=>'<article class="ql-cache-tile ql-album-photo '+(selectedPhotos().includes(index)?'is-selected':'')+'"><button type="button" class="ql-cache-image" data-album-photo="'+index+'" aria-label="查看照片"><img loading="lazy" src="'+esc(record.thumb||record.dataUrl||'')+'" alt="相册照片"></button><button type="button" class="ql-cache-favorite is-favorite" data-ql-unfavorite="'+record._cacheIndex+'" aria-label="移出相册" title="移出相册">×</button><button type="button" class="ql-cache-favorite ql-album-redraw" data-ql-redraw="'+record._cacheIndex+'" aria-label="送去工坊重绘" title="送去工坊重绘">✎</button></article>';
  const selectedPhotos=()=>String(albums.dataset.albumSelectedPhotos||'').split(',').filter(Boolean).map(Number).filter(Number.isFinite);
  const setSelectedPhotos=values=>{albums.dataset.albumSelectedPhotos=[...new Set(values)].join(',');};
  const books=[...groups.entries()];
  const currentKey=albums.dataset.albumKey||'';
  const editMode=albums.dataset.albumShelfMode||'';
  const moveMode=albums.dataset.albumMoveMode||'';
  const selectedBooks=()=>String(albums.dataset.albumSelectedBooks||'').split('|').filter(Boolean);
  const setSelectedBooks=values=>{albums.dataset.albumSelectedBooks=[...new Set(values)].join('|');};
  if(currentKey&&groups.has(currentKey)){
   const key=currentKey,allItems=groups.get(key),name=titleFor(key,allItems);
   const kindFilterAlbum=String(settings.albumKindFilter||'');
   const isEggRecord=r=>r?.source==='theater'||!!r?.theaterGroupId||/^\s*[\[【]\s*彩蛋/.test(String(r?.basePrompt||''));
   const items=kindFilterAlbum?allItems.filter(r=>kindFilterAlbum==='egg'?isEggRecord(r):!isEggRecord(r)):allItems;
   const mode=settings.albumViewMode==='flip'?'flip':'spread';
   const moving=moveMode==='select';
   albums.innerHTML=renderAlbumToolbarMarkup({backAttribute:'data-album-back',backLabel:'所有相册',eyebrow:'拾帧相册',title:'PHOTO ALBUM',count:items.length,actionMarkup:'<button type="button" class="menu_button" data-album-move>'+(moving?'完成选择并移动':'移动')+'</button>'})+(moving?'<p class="ql-muted" role="status">已选择 '+selectedPhotos().length+' 张照片，点击照片进行多选；再次点击「完成选择并移动」选择目标相册。</p>':'')+'<div class="ql-album-mode" role="group" aria-label="显示类型（彩蛋基本是正方形、画风也不一样，单独看更整齐）"><button type="button" class="menu_button '+(!kindFilterAlbum?'active':'')+'" data-album-kind="">全部</button><button type="button" class="menu_button '+(kindFilterAlbum==='normal'?'active':'')+'" data-album-kind="normal">正文</button><button type="button" class="menu_button '+(kindFilterAlbum==='egg'?'active':'')+'" data-album-kind="egg">彩蛋</button></div><div class="ql-album-mode" role="group" aria-label="照片排列方式"><button type="button" class="menu_button '+(mode==='flip'?'active':'')+'" data-album-mode="flip">翻页浏览</button><button type="button" class="menu_button '+(mode==='spread'?'active':'')+'" data-album-mode="spread">铺开浏览</button></div><div class="ql-album-paper '+(mode==='flip'?'is-flip':'is-spread')+'">'+(mode==='flip'?'<div class="ql-album-flip-book"><div class="ql-album-single-page"><button type="button" class="menu_button ql-chat-image-arrow ql-chat-image-arrow-prev ql-album-page-arrow" data-album-step="-1" aria-label="上一张"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><button type="button" class="ql-album-single-photo" data-album-photo="'+String(items[0]?._cacheIndex ?? '')+'"><img src="'+esc(items[0]?.thumb||items[0]?.dataUrl||'')+'" alt="相册照片"></button><span class="ql-album-page-number" data-album-page-number>1/'+String(items.length)+'</span><button type="button" class="menu_button ql-chat-image-arrow ql-chat-image-arrow-next ql-album-page-arrow" data-album-step="1" aria-label="下一张"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button></div></div>':renderAlbumSpreadMarkup({items,photoMarkup:record=>imageTile(record,record._cacheIndex)}) )+'</div>';
   qlPatchMissingThumbs(albums,mode==='flip'?items.slice(0,1):items.slice(0,6),'data-album-photo');
   const openMoveDialog=chosen=>{
    document.querySelector('.ql-album-move-overlay')?.remove();
    const cards=getCharacterCards();
    const names=settings.albumNames||{};
    const seen=new Set([String(key)]);
    const targets=[];
    cards.forEach((character,index)=>{const k=String(index);if(seen.has(k))return;seen.add(k);targets.push({key:k,name:String(character?.name||character?.avatar||('角色 '+(index+1))),kind:'角色卡',count:(groups.get(k)||[]).length});});
    for(const [k,name] of Object.entries(names)){if(!k||seen.has(String(k)))continue;seen.add(String(k));targets.push({key:String(k),name:String(name||k),kind:'相册',count:(groups.get(String(k))||[]).length});}
    for(const [k,list] of groups.entries()){if(seen.has(String(k)))continue;seen.add(String(k));targets.push({key:String(k),name:titleFor(k,list),kind:'相册',count:list.length});}
    const overlay=document.createElement('div');overlay.className='ql-detail-choice-overlay ql-album-move-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','移动照片');
    const panel=document.createElement('div');panel.className='ql-album-move-panel';
    panel.innerHTML='<h3>移动到相册</h3><p class="ql-muted">已选择 '+chosen.length+' 张照片。可移动到任意角色卡或已有相册，也可以新建相册。</p><div class="ql-album-move-list" data-move-list></div><div class="ql-album-move-actions"><button type="button" class="menu_button" data-move-cancel>取消</button><button type="button" class="menu_button ql-primary" data-move-confirm>移动</button></div>';
    overlay.append(panel);
    const list=panel.querySelector('[data-move-list]');
    const addRow=(target,checked)=>{const row=document.createElement('label');row.className='ql-album-move-row';const radio=document.createElement('input');radio.type='radio';radio.name='ql-album-destination';radio.value=target.key;radio.checked=!!checked;const text=document.createElement('span');text.textContent=target.name+'（'+target.kind+'，'+target.count+' 张）';row.append(radio,text);return row;};
    targets.forEach(target=>list.append(addRow(target,false)));
    if(!targets.length){const empty=document.createElement('p');empty.className='ql-muted';empty.textContent='还没有可选的角色卡或相册，请先新建一个相册。';list.append(empty);}
    const create=document.createElement('button');create.type='button';create.className='menu_button ql-album-move-create';create.textContent='＋ 新建相册';
    create.onclick=async ()=>{const label=await qlPrompt('新相册名称');if(label==null)return;const clean=label.trim();if(!clean){status('相册名称不能为空。');return;}const target='album-'+Date.now()+'-'+Math.random().toString(36).slice(2,7);settings.albumNames[target]=clean;save();const row=addRow({key:target,name:clean,kind:'相册',count:0},true);targets.push({key:target,name:clean,kind:'相册',count:0});list.append(row);row.scrollIntoView({block:'nearest'});};
    list.append(create);
    const close=()=>overlay.remove();
    panel.querySelector('[data-move-cancel]').onclick=close;
    overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
    panel.querySelector('[data-move-confirm]').onclick=()=>{
     const target=panel.querySelector('input[name="ql-album-destination"]:checked')?.value;
     if(!target){status('请先选择目标相册。');return;}
     const info=targets.find(item=>item.key===target);
     const card=/^\d+$/.test(target)?cards[Number(target)]:null;
     const targetName=info?.name||String(card?.name||settings.albumNames?.[target]||'未命名相册');
     for(const rawIndex of chosen){const record=settings.records[qlResolveRecordIndex(uidSnap[rawIndex],rawIndex)];if(record){record.albumCharacterKey=target;record.albumCharacterName=targetName;record.collection='character-album';delete record.promptEntryId;delete record.sourcePromptEntryId;delete record.sourcePromptEntryAppliedAt;}}
     save();close();albums.dataset.albumKey=target;albums.dataset.albumMoveMode='';setSelectedPhotos([]);history();renderAlbums();status('已移动 '+chosen.length+' 张照片到「'+targetName+'」。');
    };
    albums.append(overlay);
   };
   albums.querySelector('[data-album-back]')?.addEventListener('click',()=>{albums.dataset.albumKey='';albums.dataset.albumMoveMode='';setSelectedPhotos([]);renderAlbums();});
   albums.querySelector('[data-album-move]')?.addEventListener('click',()=>{
    if(!moving){albums.dataset.albumMoveMode='select';setSelectedPhotos([]);renderAlbums();return;}
    const chosen=selectedPhotos();if(!chosen.length){status('请先选择要移动的照片。');return;}
    openMoveDialog(chosen);
   });
   albums.querySelectorAll('[data-album-mode]').forEach(button=>button.addEventListener('click',()=>{settings.albumViewMode=button.dataset.albumMode;save();renderAlbums();}));
   albums.querySelectorAll('[data-album-kind]').forEach(button=>button.addEventListener('click',()=>{settings.albumKindFilter=button.dataset.albumKind||'';save();renderAlbums();}));
   const flipImage=albums.querySelector('.ql-album-single-photo img'),flipButton=albums.querySelector('.ql-album-single-photo'),pageNumber=albums.querySelector('[data-album-page-number]');
   let pageIndex=0;
   const paintFlip=()=>{if(!flipImage||!items.length)return;const item=items[pageIndex];flipImage.src=item.thumb||item.dataUrl;flipButton.dataset.albumPhoto=String(item._cacheIndex);if(pageNumber)pageNumber.textContent=String(pageIndex+1)+'/'+String(items.length);const prev=albums.querySelector('[data-album-step="-1"]'),next=albums.querySelector('[data-album-step="1"]');if(prev)prev.disabled=pageIndex===0;if(next)next.disabled=pageIndex===items.length-1;
    if(!item.thumb&&item.dataUrl)qlEnsureRecordThumb(item).then(path=>{if(path&&items[pageIndex]===item&&flipImage.isConnected)flipImage.src=path;}).catch(()=>{});};
   albums.querySelectorAll('[data-album-step]').forEach(button=>button.addEventListener('click',()=>{pageIndex=Math.max(0,Math.min(items.length-1,pageIndex+Number(button.dataset.albumStep)));paintFlip();}));
   let spreadPage=0;const spreadGrid=albums.querySelector('.ql-album-spread-grid'),spreadNumber=albums.querySelector('[data-spread-page-number]');
   const paintSpread=()=>{if(!spreadGrid)return;const totalPages=Math.max(1,Math.ceil(items.length/6));spreadPage=Math.max(0,Math.min(totalPages-1,spreadPage));const pageItems=items.slice(spreadPage*6,spreadPage*6+6);spreadGrid.innerHTML=pageItems.map(record=>imageTile(record,record._cacheIndex)).join('');if(spreadNumber)spreadNumber.textContent=String(spreadPage+1)+'/'+String(totalPages);const prev=albums.querySelector('[data-spread-step="-1"]'),next=albums.querySelector('[data-spread-step="1"]');if(prev)prev.disabled=spreadPage===0;if(next)next.disabled=spreadPage>=totalPages-1;qlPatchMissingThumbs(spreadGrid,pageItems,'data-album-photo');};
   const handlePhotoClick=event=>{const photo=event.target?.closest?.('[data-album-photo]');if(!photo)return;if(albums.dataset.albumMoveMode==='select'){event.preventDefault();event.stopPropagation();const index=Number(photo.dataset.albumPhoto),chosen=selectedPhotos();setSelectedPhotos(chosen.includes(index)?chosen.filter(value=>value!==index):[...chosen,index]);photo.closest('.ql-album-photo')?.classList.toggle('is-selected',selectedPhotos().includes(index));const hint=albums.querySelector('.ql-album-toolbar')?.nextElementSibling;if(hint?.matches('.ql-muted'))hint.textContent='已选择 '+selectedPhotos().length+' 张照片，点击照片进行多选；再次点击「完成选择并移动」选择目标相册。';return;}{const idx=Number(photo.dataset.albumPhoto);openDetail(qlResolveRecordIndex(uidSnap[idx],idx),null,'roleAlbum',key);}};
   // renderAlbums 每次重绘都会走到这里：不先摘掉上一次的监听，监听会越叠越多，偶数个监听让“选中”被反复切回去（表现为选择多张照片始终是 0 张）。
   if(albums._qlPhotoClick)albums.removeEventListener('click',albums._qlPhotoClick);
   albums._qlPhotoClick=handlePhotoClick;albums.addEventListener('click',handlePhotoClick);
   const handleRemove=event=>{const remove=event.target?.closest?.('[data-ql-unfavorite]');if(!remove)return;event.preventDefault();event.stopPropagation();const unfavIdx=Number(remove.dataset.qlUnfavorite);const record=cfg().records[qlResolveRecordIndex(uidSnap[unfavIdx],unfavIdx)];if(record){delete record.albumCharacterName;delete record.albumCharacterKey;delete record.promptEntryId;delete record.sourcePromptEntryId;delete record.sourcePromptEntryAppliedAt;record.collection='cache';save();history();renderAlbums();renderLibrary();status('已取消收藏，照片已回到底片缓存。');}};
   spreadGrid?.addEventListener('click',handleRemove);
   const handleRedraw=event=>{const b=event.target?.closest?.('[data-ql-redraw]');if(!b)return;event.preventDefault();event.stopPropagation();{const ri=Number(b.dataset.qlRedraw);qlWsOpenFromRecord(cfg().records[qlResolveRecordIndex(uidSnap[ri],ri)],{fromAlbum:true});}};
   spreadGrid?.addEventListener('click',handleRedraw);
   albums.querySelectorAll('[data-spread-step]').forEach(button=>button.addEventListener('click',()=>{spreadPage=Math.max(0,Math.min(Math.max(0,Math.ceil(items.length/6)-1),spreadPage+Number(button.dataset.spreadStep)));paintSpread();}));
   const spreadArea=albums.querySelector('.ql-album-spread-grid');let spreadStartX=0;spreadArea?.addEventListener('touchstart',event=>{spreadStartX=event.changedTouches[0].clientX;},{passive:true});spreadArea?.addEventListener('touchend',event=>{const dx=event.changedTouches[0].clientX-spreadStartX;if(Math.abs(dx)>40){spreadPage=Math.max(0,Math.min(Math.max(0,Math.ceil(items.length/6)-1),spreadPage+(dx<0?1:-1)));paintSpread();}},{passive:true});
   if(flipButton)flipButton.addEventListener('click',event=>{if(albums.dataset.albumMoveMode==='select'){handlePhotoClick(event);}});
   let startX=0;const flipArea=albums.querySelector('.ql-album-single-page');flipArea?.addEventListener('touchstart',event=>{startX=event.changedTouches[0].clientX;},{passive:true});flipArea?.addEventListener('touchend',event=>{const dx=event.changedTouches[0].clientX-startX;if(Math.abs(dx)>40){pageIndex=Math.max(0,Math.min(items.length-1,pageIndex+(dx<0?1:-1)));paintFlip();}},{passive:true});
   paintFlip();paintSpread();return;
  }
  albums.dataset.albumKey='';
  if(!settings.albumCovers||typeof settings.albumCovers!=='object'||Array.isArray(settings.albumCovers))settings.albumCovers={};
  const createCard='<article class="ql-album-card ql-album-create-card" style="'+albumCreateThemeStyle()+'"><button type="button" class="ql-album-card-open ql-album-create-open" data-album-new aria-label="新建相册"><svg class="ql-album-create-svg" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path d="M24 12v24M12 24h24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity=".82"/></svg></button></article>';
  const characterForAlbum=key=>{const ctx=getContext()||{},chars=Array.isArray(ctx.characters)?ctx.characters:[];const n=Number(key);let nm='';try{nm=String(titleFor(key,groups.get(key)||[])||'').trim();}catch{}
   // 相册键是角色卡的序号：新增/删除/重排角色卡后，同一个序号会指到别的角色，头像就乱了。名字能唯一对上时以名字为准。
   if(nm){const byName=chars.filter(ch=>String(ch?.name||'').trim()===nm);if(byName.length===1)return byName[0];if(byName.length>1&&Number.isInteger(n)&&byName.includes(chars[n]))return chars[n];}
   if(String(key).trim()!==''&&Number.isInteger(n)&&n>=0&&chars[n])return chars[n];return chars.find(ch=>String(ch?.name||'')===String(key)||String(ch?.avatar||'')===String(key))||null;};
  const cards=books.map(([key,items])=>{const name=titleFor(key,items),selected=selectedBooks().includes(key),manualCover=settings.albumCovers[key],character=characterForAlbum(key),avatar=character?.avatar?'/characters/'+encodeURIComponent(String(character.avatar)):'';const cover=manualCover||avatar;return '<article class="ql-album-card '+(selected?'is-selected':'')+'"><button type="button" class="ql-album-card-open" data-open-album="'+esc(key)+'" aria-label="打开'+esc(name)+'相册"><span class="ql-album-card-cover">'+(cover?'<img src="'+String(cover).replace(/&/g,'&amp;').replace(/"/g,'&quot;')+'" alt="" loading="lazy" onerror="this.closest(\'.ql-album-card-cover\').innerHTML=\'<span class=&quot;ql-album-cover-placeholder&quot;><span class=&quot;ql-album-placeholder-mark&quot;>✳</span><span>PHOTO ALBUM</span></span>\'">':'<span class="ql-album-cover-placeholder"><span class="ql-album-placeholder-mark">✳</span><span>PHOTO ALBUM</span></span>')+'</span></button><div class="ql-album-card-caption"><div class="ql-album-card-caption-text"><strong>'+esc(name)+'</strong><span>'+items.length+' 张照片</span></div><button type="button" class="ql-album-more" data-album-more="'+esc(key)+'" aria-label="相册菜单">⋮</button><div class="ql-album-more-menu" data-album-menu="'+esc(key)+'" hidden><div class="ql-album-more-menu-panel" role="dialog" aria-modal="true" aria-label="相册操作"><strong class="ql-album-more-menu-title">相册操作</strong><button type="button" data-album-edit-cover="'+esc(key)+'">编辑封面取景</button><button type="button" data-album-cover="'+esc(key)+'">更换封面图片</button><button type="button" data-album-restore-cover="'+esc(key)+'">恢复角色头像</button><button type="button" data-album-rename="'+esc(key)+'">编辑名称</button><button type="button" data-album-delete="'+esc(key)+'">删除相册</button></div></div></div></article>';}).join('');
  const shelfPageCount=Math.max(1,Math.ceil((books.length+1)/9));let shelfPage=Math.max(0,Math.min(shelfPageCount-1,Number(albums.dataset.albumShelfPage||0)));albums.dataset.albumShelfPage=String(shelfPage);const shelfCards=(createCard+cards).match(/<article class="ql-album-card[\s\S]*?<\/article>/g)||[];const visibleShelfCards=shelfCards.slice(shelfPage*9,shelfPage*9+9).join('');
  albums.innerHTML='<section class="ql-album-library-shell"><div class="ql-album-library-heading"><div class="ql-album-library-title"><h3>拾帧相册</h3><span class="ql-album-library-subtitle">Framehaven · 每一帧，都有自己的故事</span></div><span class="ql-album-library-count">'+books.length+' 个相册</span></div><div class="ql-album-shelf-pager"><button type="button" class="ql-album-shelf-arrow ql-album-shelf-prev" data-shelf-step="-1" aria-label="上一页">‹</button><div class="ql-album-grid">'+visibleShelfCards+'</div><button type="button" class="ql-album-shelf-arrow ql-album-shelf-next" data-shelf-step="1" aria-label="下一页">›</button></div><div class="ql-album-shelf-page-number">'+(shelfPage+1)+' / '+shelfPageCount+'</div></section><input type="file" accept="image/*" data-album-cover-input hidden><div class="ql-album-crop-modal" data-album-crop-modal hidden><div class="ql-album-crop-panel" role="dialog" aria-modal="true" aria-label="调整相册封面"><div class="ql-album-crop-heading"><strong>调整封面</strong><span>拖动图片调整取景范围</span></div><div class="ql-album-crop-viewport" data-crop-viewport><img data-crop-image alt="封面裁剪预览"></div><div class="ql-album-crop-control"><span>缩放</span><svg class="ql-crop-slider" data-svg-slider="zoom" viewBox="0 0 260 28" role="slider" tabindex="0" aria-label="缩放" aria-valuemin="1" aria-valuemax="3" aria-valuenow="1"><line x1="10" y1="14" x2="250" y2="14" class="ql-crop-slider-base"/><line x1="10" y1="14" x2="10" y2="14" class="ql-crop-slider-fill"/><circle cx="10" cy="14" r="6" class="ql-crop-slider-thumb"/></svg><input type="range" data-crop-zoom min="1" max="3" step=".01" value="1" aria-hidden="true" tabindex="-1"></div><div class="ql-album-crop-control"><span>左右</span><svg class="ql-crop-slider" data-svg-slider="x" viewBox="0 0 260 28" role="slider" tabindex="0" aria-label="左右取景" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"><line x1="10" y1="14" x2="250" y2="14" class="ql-crop-slider-base"/><line x1="10" y1="14" x2="130" y2="14" class="ql-crop-slider-fill"/><circle cx="130" cy="14" r="6" class="ql-crop-slider-thumb"/></svg><input type="range" data-crop-x min="0" max="100" value="50" aria-hidden="true" tabindex="-1"></div><div class="ql-album-crop-control"><span>上下</span><svg class="ql-crop-slider" data-svg-slider="y" viewBox="0 0 260 28" role="slider" tabindex="0" aria-label="上下取景" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"><line x1="10" y1="14" x2="250" y2="14" class="ql-crop-slider-base"/><line x1="10" y1="14" x2="130" y2="14" class="ql-crop-slider-fill"/><circle cx="130" cy="14" r="6" class="ql-crop-slider-thumb"/></svg><input type="range" data-crop-y min="0" max="100" value="50" aria-hidden="true" tabindex="-1"></div><div class="ql-album-crop-actions"><button type="button" data-crop-cancel>取消</button><button type="button" data-crop-save>设为封面</button></div></div></div>';
  albums.querySelectorAll('[data-shelf-step]').forEach(button=>button.addEventListener('click',()=>{const total=Math.max(1,Math.ceil((books.length+1)/9));albums.dataset.albumShelfPage=String(Math.max(0,Math.min(total-1,Number(albums.dataset.albumShelfPage||0)+Number(button.dataset.shelfStep))));renderAlbums();}));
  const shelfPrev=albums.querySelector('[data-shelf-step="-1"]'),shelfNext=albums.querySelector('[data-shelf-step="1"]');if(shelfPrev)shelfPrev.disabled=shelfPage===0;if(shelfNext)shelfNext.disabled=shelfPage>=shelfPageCount-1;
  albums.querySelectorAll('[data-open-album]').forEach(button=>button.addEventListener('click',()=>{albums.dataset.albumKey=button.dataset.openAlbum;albums.dataset.albumMoveMode='';setSelectedPhotos([]);renderAlbums();}));
  // Bind the three-dot action directly to freshly-rendered buttons as well as the delegated fallback.
  albums.querySelectorAll('[data-album-more]').forEach(button=>button.addEventListener('click',event=>{
   event.preventDefault();event.stopPropagation();
   const key=button.dataset.albumMore;
   const menus=[...albums.querySelectorAll('[data-album-menu]'),...document.querySelectorAll('html > .ql-album-menu-portal[data-album-menu]')];
   menus.forEach(menu=>{menu.hidden=true;});
   const menu=menus.find(item=>item.dataset.albumMenu===key);
   if(!menu)return;
   menu.classList.add('ql-album-menu-portal');
   document.documentElement.append(menu);
   qlSyncPopupTheme(menu);
   menu.hidden=false;
  }));
  albums.querySelectorAll('[data-album-menu]').forEach(menu=>menu.addEventListener('click',event=>{
   if(event.target===menu||event.target.closest('.ql-album-more-menu-panel button')){
    menu.hidden=true;
    menu.classList.remove('ql-album-menu-portal');
    albums.append(menu);
   }
  },true));

  const cropModal=albums.querySelector('[data-album-crop-modal]'),cropImage=albums.querySelector('[data-crop-image]'),cropViewport=albums.querySelector('[data-crop-viewport]'),zoomControl=albums.querySelector('[data-crop-zoom]'),xControl=albums.querySelector('[data-crop-x]'),yControl=albums.querySelector('[data-crop-y]');
  let cropSource=null,cropKey='',cropNaturalW=0,cropNaturalH=0,dragPoint=null;
  const updateCropPreview=()=>{if(!cropImage||!cropViewport||!cropNaturalW||!cropNaturalH)return;const scale=Math.max(cropViewport.clientWidth/cropNaturalW,cropViewport.clientHeight/cropNaturalH)*Number(zoomControl.value||1),w=cropNaturalW*scale,h=cropNaturalH*scale;cropImage.style.width=w+'px';cropImage.style.height=h+'px';cropImage.style.maxWidth='none';cropImage.style.maxHeight='none';const maxX=Math.max(0,w-cropViewport.clientWidth),maxY=Math.max(0,h-cropViewport.clientHeight);cropImage.style.left=(-maxX*Number(xControl.value||50)/100)+'px';cropImage.style.top=(-maxY*Number(yControl.value||50)/100)+'px';};
  const closeCrop=()=>{cropModal.hidden=true;cropSource=null;cropImage.removeAttribute('src');};
  const openCropForSource=(key,source)=>{if(!source){status('当前相册没有可编辑的封面图片。');return;}cropKey=key;cropSource=new Image();cropSource.onload=()=>{cropNaturalW=cropSource.naturalWidth;cropNaturalH=cropSource.naturalHeight;if(!cropNaturalW||!cropNaturalH){status('封面图片读取失败，请重试。');return;}cropImage.src=source;zoomControl.value='1';xControl.value='50';yControl.value='50';cropModal.hidden=false;requestAnimationFrame(updateCropPreview);};cropSource.onerror=()=>{cropSource=null;status('封面图片读取失败，暂时无法编辑取景范围。');};cropSource.src=source;};
  albums.querySelectorAll('[data-album-cover]').forEach(button=>button.addEventListener('click',()=>{albums.dataset.coverTarget=button.dataset.albumCover;albums.querySelector('[data-album-cover-input]')?.click();}));
  albums.querySelectorAll('[data-album-edit-cover]').forEach(button=>button.addEventListener('click',()=>{const key=button.dataset.albumEditCover;const character=characterForAlbum(key);const source=settings.albumCovers[key]||(character?.avatar?'/characters/'+encodeURIComponent(String(character.avatar)):'');openCropForSource(key,source);}));
  albums.querySelectorAll('[data-album-restore-cover]').forEach(button=>button.addEventListener('click',()=>{const key=button.dataset.albumRestoreCover;delete settings.albumCovers[key];save();renderAlbums();status('已恢复角色卡头像作为相册封面。');}));
  albums.querySelector('[data-album-cover-input]')?.addEventListener('change',event=>{const file=event.target.files?.[0],key=albums.dataset.coverTarget;event.target.value='';if(!file||!key)return;if(!file.type.startsWith('image/')){status('请选择图片文件。');return;}if(file.size>15*1024*1024){status('封面原图请小于 15 MB。');return;}const reader=new FileReader();reader.onload=()=>{cropSource=new Image();cropKey=key;cropSource.onload=()=>{cropNaturalW=cropSource.naturalWidth;cropNaturalH=cropSource.naturalHeight;cropImage.src=reader.result;zoomControl.value='1';xControl.value='50';yControl.value='50';cropModal.hidden=false;requestAnimationFrame(updateCropPreview);};cropSource.onerror=()=>status('图片读取失败，请换一张图片。');cropSource.src=reader.result;};reader.readAsDataURL(file);});
  const sliderInputs={zoom:zoomControl,x:xControl,y:yControl};
  const paintSvgSlider=name=>{const svg=albums.querySelector('[data-svg-slider="'+name+'"]'),input=sliderInputs[name];if(!svg||!input)return;const min=Number(input.min||0),max=Number(input.max||100),value=Number(input.value||min),x=10+240*(value-min)/(max-min||1);svg.querySelector('.ql-crop-slider-fill').setAttribute('x2',String(x));svg.querySelector('.ql-crop-slider-thumb').setAttribute('cx',String(x));svg.setAttribute('aria-valuenow',String(value));};
  const setSvgSlider=(name,event)=>{const svg=albums.querySelector('[data-svg-slider="'+name+'"]'),input=sliderInputs[name];if(!svg||!input)return;const rect=svg.getBoundingClientRect(),ratio=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));input.value=String(Number(input.min||0)+ratio*(Number(input.max||100)-Number(input.min||0)));input.dispatchEvent(new Event('input',{bubbles:true}));};
  albums.querySelectorAll('[data-svg-slider]').forEach(svg=>{const name=svg.dataset.svgSlider;let dragging=false;svg.addEventListener('pointerdown',event=>{dragging=true;svg.setPointerCapture?.(event.pointerId);setSvgSlider(name,event);});svg.addEventListener('pointermove',event=>{if(dragging)setSvgSlider(name,event);});['pointerup','pointercancel','lostpointercapture'].forEach(type=>svg.addEventListener(type,()=>{dragging=false;}));svg.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const input=sliderInputs[name],step=Number(input.step||1);if(event.key==='Home')input.value=input.min;else if(event.key==='End')input.value=input.max;else input.value=String(Math.max(Number(input.min),Math.min(Number(input.max),Number(input.value)+(event.key==='ArrowRight'?1:-1)*step*Math.max(1,(Number(input.max)-Number(input.min))/100))));input.dispatchEvent(new Event('input',{bubbles:true}));});});
  const syncSvgSliders=()=>Object.keys(sliderInputs).forEach(paintSvgSlider);
  [zoomControl,xControl,yControl].forEach(input=>input?.addEventListener('input',()=>{updateCropPreview();syncSvgSliders();}));
  syncSvgSliders();
  cropViewport?.addEventListener('pointerdown',event=>{if(!cropImage.src)return;dragPoint={x:event.clientX,y:event.clientY,left:parseFloat(cropImage.style.left)||0,top:parseFloat(cropImage.style.top)||0};cropViewport.setPointerCapture?.(event.pointerId);});
  cropViewport?.addEventListener('pointermove',event=>{if(!dragPoint)return;const maxX=Math.max(0,cropImage.offsetWidth-cropViewport.clientWidth),maxY=Math.max(0,cropImage.offsetHeight-cropViewport.clientHeight);cropImage.style.left=Math.max(-maxX,Math.min(0,dragPoint.left+event.clientX-dragPoint.x))+'px';cropImage.style.top=Math.max(-maxY,Math.min(0,dragPoint.top+event.clientY-dragPoint.y))+'px';if(maxX)xControl.value=String(Math.round(-parseFloat(cropImage.style.left)/maxX*100));if(maxY)yControl.value=String(Math.round(-parseFloat(cropImage.style.top)/maxY*100));});
  ['pointerup','pointercancel','lostpointercapture'].forEach(name=>cropViewport?.addEventListener(name,()=>{dragPoint=null;}));
  albums.querySelector('[data-crop-cancel]')?.addEventListener('click',closeCrop);
  cropModal?.addEventListener('click',event=>{if(event.target===cropModal)closeCrop();});
  albums.querySelector('[data-crop-save]')?.addEventListener('click',()=>{if(!cropSource||!cropKey)return;const width=600,height=600,scale=Math.max(width/cropNaturalW,height/cropNaturalH)*Number(zoomControl.value||1),sw=width/scale,sh=height/scale,maxSX=Math.max(0,cropNaturalW-sw),maxSY=Math.max(0,cropNaturalH-sh),sx=maxSX*Number(xControl.value||50)/100,sy=maxSY*Number(yControl.value||50)/100,canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d');if(!ctx){status('无法处理这张图片，请换一张。');return;}ctx.drawImage(cropSource,sx,sy,sw,sh,0,0,width,height);try{settings.albumCovers[cropKey]=canvas.toDataURL('image/jpeg',.88);save();closeCrop();renderAlbums();status('相册封面已更新。');}catch(error){status('封面保存失败，图片可能过大，请换一张。');}});
  albums.querySelectorAll('[data-album-rename]').forEach(button=>button.addEventListener('click',async ()=>{const key=button.dataset.albumRename,old=titleFor(key,groups.get(key)||[]),next=await qlPrompt('编辑相册名称',old);if(next==null)return;const clean=next.trim();if(!clean){status('相册名称不能为空。');return;}settings.albumNames[key]=clean;for(const record of settings.records||[])if(String(record.albumCharacterKey||record.albumCharacterName||'current')===key)record.albumCharacterName=clean;save();renderAlbums();status('相册名称已更新。');}));
  albums.querySelectorAll('[data-album-delete]').forEach(button=>button.addEventListener('click',async ()=>{const key=button.dataset.albumDelete,name=titleFor(key,groups.get(key)||[]);if(!await qlConfirm('删除相册「'+name+'」？照片仍会保留在影像缓存中。'))return;delete settings.albumNames[key];delete settings.albumCovers[key];for(const record of settings.records||[])if(String(record.albumCharacterKey||record.albumCharacterName||'current')===key){delete record.albumCharacterKey;delete record.albumCharacterName;}save();renderAlbums();status('相册已删除，照片仍保留在影像缓存中。');}));
  albums.querySelector('[data-album-new]')?.addEventListener('click',async ()=>{const next=await qlPrompt('新建相册名称');if(next==null)return;const clean=next.trim();if(!clean){status('相册名称不能为空。');return;}const key='album-'+Date.now()+'-'+Math.random().toString(36).slice(2,7);settings.albumNames[key]=clean;save();renderAlbums();status('已新建相册。');});
  // Each rendered [data-album-more] button has a direct click handler above.
  // Avoid a second capturing handler toggling the same menu closed immediately.
  };
 const setAlbumView=view=>{const albumMode=view==='albums';if(cacheView)cacheView.hidden=albumMode;if(albums)albums.hidden=!albumMode;viewTabs.forEach(button=>{const active=button.dataset.albumView===view;button.classList.toggle('active',active);button.setAttribute('aria-selected',String(active));});if(albumMode)renderAlbums();};
 viewTabs.forEach(button=>button.onclick=()=>setAlbumView(button.dataset.albumView));
 const footer=$('#ql-cache-footer');
 const clearPlan=(days,keepSlots)=>{const recs=s.records||[],cut=days>0?Date.now()-days*86400000:Infinity,best=new Map(),keepLatest=new Set();
  if(keepSlots){for(const r of recs){if(!r||!r.dataUrl||!r.taskKey)continue;const src=r.source||'chat';if(src!=='chat'&&src!=='statusbar')continue;const k=(r.chatId||'')+'|'+String(r.taskKey).replace(/:manual:\d+$/,'');const o=best.get(k);if(!o||(r.at||0)>(o.at||0))best.set(k,r);}for(const r of best.values())keepLatest.add(r);}
  const keep=[],drop=[];for(const r of recs){const prot=!r||r.albumCharacterName||isPromptGalleryRecord(r,s)||keepLatest.has(r)||(r.at||0)>cut;(prot?keep:drop).push(r);}
  return {keep,drop,slots:keepLatest.size};};
 const rangeSel=footer?.querySelector('#ql-clear-range'),tip=footer?.querySelector('#ql-clear-tip');
 {const lim=footer?.querySelector('#ql-record-limit');if(lim){lim.value=String(s.recordLimit??800);if(lim.value!==String(s.recordLimit??800))lim.value='800';lim.onchange=()=>{s.recordLimit=Number(lim.value);const n=qlTrimRecords(s);save();if(n)history();status(n?'已按新上限清掉 '+n+' 条最旧的缓存。':'已保存自动保留上限。');};}}
 {const btn=footer?.querySelector('#ql-local-backup-restore'),tip=footer?.querySelector('#ql-local-backup-status');
  const paint=()=>{if(!tip)return;const b=qlReadLocalBackup();tip.textContent=b?('浏览器本地备份：'+b.records.length+' 条，'+new Date(b.savedAt).toLocaleString()):'浏览器里还没有本地备份（生成几张图之后会自动开始写）。';};
  paint();
  if(btn)btn.onclick=async()=>{const b=qlReadLocalBackup();if(!b||!b.records.length){status('浏览器里还没有本地应急备份。');return;}
   if(!await qlConfirm('检测到浏览器本地备份（'+b.records.length+' 条，'+new Date(b.savedAt).toLocaleString()+'）。会把里面当前缓存没有的记录补回来，已有的不会重复、不会覆盖。继续？'))return;
   const r=qlRestoreFromLocalBackup();history();paint();status(r.added?'已从本地备份补回 '+r.added+' 条记录。':'本地备份里的记录都已经在当前缓存里了，没有需要补的。');};}
 const refreshTip=()=>{if(!tip)return;const days=Number(rangeSel?.value||0),p=clearPlan(days,true);const bytes=(s.records||[]).reduce((n,r)=>n+(r&&r.dataUrl?String(r.dataUrl).length*0.75:0),0),mb=bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.round(bytes/1024)+' KB';tip.textContent='当前缓存约 '+mb+'。'+(p.drop.length?('将清理 '+p.drop.length+' 张；相册 / 图集里的照片和正文里每格当前的图（'+p.slots+' 张）会保留。'):'没有可清理的缓存（相册 / 图集照片和正文当前图会保留）。');};
 if(rangeSel){rangeSel.onchange=refreshTip;}refreshTip();
 const dupPlan=()=>{const seen=new Set(),drop=new Set();(s.records||[]).forEach((r,i)=>{if(!r||!r.dataUrl||r.albumCharacterName||isPromptGalleryRecord(r,s))return;const k=(v=>{const t=String(v).trim();if(/^data:/i.test(t)||/^https?:\/\//i.test(t))return t;try{return new URL(t.startsWith('/')?t:'/'+t,window.location.origin).href;}catch{return t;}})(r.dataUrl);if(seen.has(k))drop.add(i);else seen.add(k);});return drop;};
 const dedupeBtn=footer?.querySelector('#ql-dedupe');if(dedupeBtn){const n=dupPlan().size;dedupeBtn.textContent=n?'合并重复（'+n+'）':'合并重复';dedupeBtn.onclick=async()=>{const drop=dupPlan();if(!drop.size){status('没有发现完全一样的重复图。');return;}if(!await qlConfirm('发现 '+drop.size+' 张重复（一模一样的图），合并后每组只留最新的一张。继续？'))return;const all=s.records||[],dropped=all.filter((r,i)=>drop.has(i)),kept=all.filter((r,i)=>!drop.has(i));s.records=kept;save();history();qlPurgeDroppedRecordFiles(dropped,kept);status('已合并 '+drop.size+' 张重复图。');};}
 const doClear=async(keepSlots)=>{const days=Number(rangeSel?.value||0),p=clearPlan(days,keepSlots);if(!p.drop.length){status('没有可清理的缓存。');return;}
  const label=days>0?days+' 天前的':'全部';
  if(!await qlConfirm((keepSlots?'清理'+label+'缓存？将删除 '+p.drop.length+' 张。收藏到相册 / 图集的照片，以及正文里每个格子当前的那张图会保留。':'彻底清空'+label+'缓存？将删除 '+p.drop.length+' 张，包括正文里每个格子当前的图（重新打开聊天后这些格子需要重新生成）。相册 / 图集里的照片仍会保留。')))return;
  s.records=p.keep;save();history();qlPurgeDroppedRecordFiles(p.drop,p.keep);try{navigator.vibrate?.(18);}catch{}status('已清理 '+p.drop.length+' 张缓存'+(keepSlots?'，正文当前图已保留。':'。')+'（含酒馆硬盘上的原图文件）');};
 const clearButton=footer?.querySelector('#ql-clear');if(clearButton)clearButton.onclick=()=>doClear(true);
 const clearAll=footer?.querySelector('#ql-clear-all');if(clearAll)clearAll.onclick=()=>doClear(false);
 // 单独一个按钮：不管「清理范围」下拉框选的是什么天数，也不管正文格子当前是不是正显示着，
 // 只认「收藏到相册」和「提示词图集」这两类——除了这些，别的缓存记录一律清掉。
 const clearKeepFavorites=footer?.querySelector('#ql-clear-keep-favorites');
 if(clearKeepFavorites)clearKeepFavorites.onclick=async()=>{
  const p=clearPlan(0,false);
  if(!p.drop.length){status('没有可清理的缓存（收藏 / 图集之外已经没有别的记录了）。');return;}
  if(!await qlConfirm('只保留收藏到相册 / 图集里的照片，其余全部清掉——包括正文里每个格子当前显示的图（重新打开聊天后这些格子需要重新生成），也不看清理范围选的是多少天。将删除 '+p.drop.length+' 张，确定继续？'))return;
  s.records=p.keep;save();history();qlPurgeDroppedRecordFiles(p.drop,p.keep);try{navigator.vibrate?.(18);}catch{}
  status('已清理 '+p.drop.length+' 张缓存，只留下收藏 / 图集里的照片。');
 };
 let modal=document.getElementById('ql-image-cache-modal');
 if(!modal){
  const modalHost=document.getElementById('ql-overlay')||document.body;modalHost.insertAdjacentHTML('beforeend','<div id="ql-image-cache-modal" hidden role="dialog" aria-modal="true" aria-label="图片详情"><div class="ql-cache-modal-panel"><button type="button" class="menu_button ql-cache-modal-close ql-universal-close" aria-label="关闭图片详情" title="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button><div class="ql-cache-modal-content"></div></div></div>');
  modal=document.getElementById('ql-image-cache-modal');
  modal.querySelector('.ql-cache-modal-close').addEventListener('click',e=>{e.preventDefault();e.stopPropagation();modal.hidden=true;modal.style.display='none';});
  modal.addEventListener('click',e=>{if(e.target===modal){modal.hidden=true;modal.style.display='';}});
 }
 // 委托关闭详情按钮：兼容拾帧热重载后详情 DOM 已存在、旧按钮监听未重新挂载的情况。
 if(!document.documentElement.dataset.qlDetailCloseDelegated){
  document.documentElement.dataset.qlDetailCloseDelegated='1';
  document.addEventListener('click',event=>{
   const button=event.target?.closest?.('#ql-image-cache-modal .ql-cache-modal-close');
   if(!button)return;
   event.preventDefault();event.stopPropagation();
   const detail=document.getElementById('ql-image-cache-modal');
   if(detail){detail.hidden=true;detail.style.display='none';}
  },true);
 }
 const openDetail=(index,galleryContext=null,detailContext='cache',explicitAlbumKey=null)=>{
  const r=records[index];if(!r)return;
  const preset=r.preset||null,vibe=r.vibe||null,meta=r.config||{};
  const content=modal.querySelector('.ql-cache-modal-content');
  const themePanel=document.querySelector('#shizhen-panel');
  if(themePanel){const theme=getComputedStyle(themePanel);for(const name of ['--ql-accent','--ql-panel','--ql-card','--ql-text','--ql-border','--ql-muted','--ql-field','--ql-button-bg','--ql-button-hover','--ql-button-active','--ql-button-border','--ql-button-text','--SmartThemeBodyColor','--SmartThemeBorderColor','--SmartThemeBlurTintColor','--SmartThemeEmColor','--SmartThemeQuoteColor','--SmartThemeUnderlineColor']){modal.style.removeProperty(name);const value=theme.getPropertyValue(name).trim();if(value)modal.style.setProperty(name,value);}}
  const createdAt=new Date(r.at||Date.now());
  const npd=r.naiPromptData&&Array.isArray(r.naiPromptData.characters)&&r.naiPromptData.characters.length?r.naiPromptData:null;
  const promptSource=npd?'Base Prompt\n'+(npd.basePrompt||'（空）')+'\n\nCharacter Prompts\n'+npd.characters.map((x,i)=>(i+1)+'. '+x.prompt).join('\n'):String(r.prompt||r.basePrompt||'');
  const artistPositive=String(preset?.positive||'').trim();
  // 「画面提示词」= 用户原本写的画面提示词（不含画师串、不含自动注入的角色外貌）；没有保存原文的旧记录才回退到剥离画师串。
  const promptText=String(r.basePrompt||'').trim()||(artistPositive&&promptSource.includes(artistPositive)
   ?promptSource.split(artistPositive).join(' ').replace(/(?:\s*[,，、]\s*){2,}/g,', ').replace(/^[\s,，、]+|[\s,，、]+$/g,'').trim()
   :promptSource);
  const promptWords=promptText.split(/[,，\n]+/).map(x=>x.trim()).filter(Boolean).length;
  const vibeCount=Array.isArray(vibe?.entries)?vibe.entries.length:0;
  // 具体用了哪几条 Vibe、各自强度多少：调试时经常忘记存组合又忘了当时加了什么，这里直接列出来，不用再翻 JSON。
  const vibeBreakdown=Array.isArray(vibe?.entries)&&vibe.entries.length?vibe.entries.map((entry,i)=>esc(entry?.name||entry?.identifier||('参考 '+(i+1)))+'　'+Number(entry?.strength??0.6).toFixed(2)).join('<br>'):'';
  // 「画师串预设」手风琴的正文/负向词，不管新旧记录，其实都已经分别包含在「最终提交给 NAI 的完整提示词」
  // （正文部分）和「负向提示词」（负向部分）这两栏里了——存不存全文都一样是重复显示，所以这个手风琴直接不要了，
  // 画师串叫什么名字看上面角标就行。「完整生成参数」只有旧记录还留着这份快照时才出现，而且只挑纯生成参数
  // （步数/CFG/Rescale/采样器/调度器/模型）展示，provider/size/quality/negative 这些别处已经有的字段不重复列。
  const metaAccordion=(meta&&meta.nai)?('<details><summary><span>完整生成参数</span><small>ADVANCED</small></summary><div class="ql-cache-accordion-body"><p class="ql-vibe-detail-breakdown">步数　'+esc(meta.nai.steps??'—')+'<br>CFG　'+esc(meta.nai.scale??'—')+'<br>CFG Rescale　'+esc(meta.nai.cfgRescale??'—')+'<br>采样器　'+esc(meta.nai.sampler||'—')+'<br>调度器　'+esc(meta.nai.scheduler||'—')+'<br>模型　'+esc(meta.model||'—')+'</p></div></details>'):((meta&&meta.model)?('<details><summary><span>完整生成参数</span><small>ADVANCED</small></summary><div class="ql-cache-accordion-body"><p class="ql-vibe-detail-breakdown">模型　'+esc(meta.model||'—')+'</p></div></details>'):'');
  content.innerHTML='<div class="ql-cache-detail-hero"><div class="ql-cache-detail-image-wrap"><img class="ql-cache-large" src="'+esc(r.dataUrl||'')+'" alt="生成结果"></div><div class="ql-cache-detail-heading"><span class="ql-cache-eyebrow">IMAGE ARCHIVE · 拾帧缓存</span><h3>生成记录</h3><p>'+esc(createdAt.toLocaleString())+'</p><div class="ql-cache-badges"><span>'+esc(r.provider||'未知后端')+'</span><span>'+esc(r.model||meta.model||'未知模型')+'</span><span>'+esc(r.size||meta.size||'尺寸未知')+'</span></div></div></div><div class="ql-cache-stat-grid"><div class="ql-cache-stat"><span>提示词条目</span><strong>'+promptWords+'</strong></div><div class="ql-cache-stat"><span>Vibe 参考</span><strong>'+(vibe?.name?esc(vibe.name)+' · ':'')+vibeCount+'</strong></div><div class="ql-cache-stat"><span>画师串</span><strong>'+esc(preset?.name||'未使用')+'</strong></div></div><section class="ql-cache-prompt-section"><div class="ql-cache-section-title"><div><span class="ql-cache-eyebrow">PROMPT</span><h4>画面提示词</h4></div><button type="button" class="ql-cache-copy-icon ql-cache-copy-pill" data-copy-positive aria-label="复制画面提示词" title="复制画面提示词"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="8" y="8" width="11" height="13" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3"></path></svg></button></div><div class="ql-cache-prompt-box"><pre>'+esc(promptText||'此记录没有保存正向提示词')+'</pre></div></section><div class="ql-cache-detail-actions"><button type="button" class="menu_button ql-cache-action-primary" data-modal-load>载入提示词</button><button type="button" class="menu_button" data-modal-save>保存图片</button><button type="button" class="menu_button" data-modal-workshop>送去工坊重绘</button></div><div class="ql-cache-accordions"><details><summary><span>最终提交给 NAI 的完整提示词</span><small>FINAL PROMPT</small></summary><div class="ql-cache-accordion-body"><pre>'+esc(promptSource||'未记录')+'</pre><button type="button" class="menu_button" data-copy-final>复制完整提示词</button></div></details><details><summary><span>负向提示词</span><small>NEGATIVE PROMPT</small></summary><div class="ql-cache-accordion-body"><pre>'+esc(r.negative||meta.negative||'未记录')+'</pre></div></details><details><summary><span>Vibe 参考</span><small>'+esc(vibe?.name||'未使用')+' · '+vibeCount+' 条参考</small></summary><div class="ql-cache-accordion-body">'+(vibeBreakdown?'<p class="ql-vibe-detail-breakdown">'+vibeBreakdown+'</p>':'<p class="ql-muted">未使用 Vibe。</p>')+'</div></details>'+metaAccordion+'</div>';
  content.querySelector('[data-copy-final]')?.addEventListener('click',async()=>{try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(promptSource);else{const area=document.createElement('textarea');area.value=promptSource;area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();document.execCommand('copy');area.remove();}status('已复制最终提交的完整提示词。');}catch{status('复制失败：请长按文本手动复制。');}});
  content.querySelector('[data-copy-positive]').onclick=async()=>{const value=promptText;try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);}else{const area=document.createElement('textarea');area.value=value;area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();const ok=document.execCommand('copy');area.remove();if(!ok)throw new Error('浏览器未允许复制');}const button=content.querySelector('[data-copy-positive]');button.classList.add('is-copied');button.setAttribute('title','已复制');button.setAttribute('aria-label','已复制正向提示词');status('已复制画面提示词。');setTimeout(()=>{button.classList.remove('is-copied');button.setAttribute('title','复制画面提示词');button.setAttribute('aria-label','复制画面提示词');},1300);}catch(error){status('复制失败：请长按画面提示词文本手动复制。');}};
  const detailImage=content.querySelector('.ql-cache-large');if(detailImage){detailImage.title='点击放大查看原图';detailImage.style.cursor='zoom-in';detailImage.addEventListener('click',()=>openViewfinderImage(r.dataUrl||detailImage.currentSrc||detailImage.src));}
  content.querySelector('[data-modal-workshop]')?.addEventListener('click',()=>qlWsOpenFromRecord(r,{fromAlbum:!!r.albumCharacterName}));
  content.querySelector('[data-modal-load]').onclick=()=>{$('#ql-prompt').value=promptText;read();modal.hidden=true;modal.style.display='';
   // 这张照片本来就收藏在某个角色相册里的话，顺手把「收藏目标相册」也指回那个相册——
   // 从相册里载入提示词接着跑图，十有八九也是想把新图收藏回同一个相册，不用再手动选一遍。
   let albumTip='';
   // 优先用「这张照片是从哪个相册页面点进来的」——角色相册详情页打开时当场传下来的 key，
   // 100% 准确；没有这个上下文（比如从底片缓存直接打开的）才退回去猜这张照片自己记录的归属字段。
   const sourceAlbumKey=String(explicitAlbumKey||r.albumCharacterKey||r.albumCharacterName||'');
   if(sourceAlbumKey&&(explicitAlbumKey||(r.albumCharacterName&&r.collection!=='prompt-gallery'&&r.collection!=='cache'))){
    const conf=cfg();
    // 这里不写 conf.viewfinderAlbumTargetKey——那是长期默认相册，用户明确说了载入提示词只是
    // 临时想收藏回这一个相册，不想把长期默认改掉。改用一个不落盘的一次性变量，只在下一次点
    // 收藏时生效一次，用完立刻清空，之后自动恢复长期默认，不需要刷新网页。
    qlPendingAlbumTarget=sourceAlbumKey;
    // 真正卡住"收藏回相册"的根因在这：只要载入的这段提示词文字跟提示词库里任意一条存的内容碰巧
    // 匹配上，生成时就会被判定成"由提示词库条目生成"，收藏时会直接归入那条提示词的图集，完全不看
    // 上面刚设置的收藏目标相册。载入相册照片的提示词本来就是想重roll再收藏回同一个相册，不是想
    // 重新关联提示词库，所以这里顺手清掉 activePromptEntryId 并打开"已取消自动关联"标记。
    delete conf.activePromptEntryId;delete conf.activePromptEntryAppliedAt;conf.viewfinderPromptUnlinked=true;
    save();syncViewfinderAlbumTargets();
    // sync 函数里"下拉框当前显示值优先"的逻辑会导致它选不中刚设的临时目标（因为那读的是
    // 重建选项前的旧值），这里直接把下拉框显示值强制掰过去，给个看得见的即时反馈。
    const select=$('#ql-result-album-target');
    if(select&&[...select.options].some(option=>option.value===sourceAlbumKey))select.value=sourceAlbumKey;
    const albumName=[...(select?.options||[])].find(option=>option.value===sourceAlbumKey)?.textContent;
    albumTip=albumName?'，本次将临时收藏到「'+albumName+'」（仅这一次，收藏后自动恢复你的长期默认相册）':'';
   }
   {const root=$('#shizhen-panel');root?.querySelector('button.ql-tab[data-page="generate"]')?.click();root?.querySelector('.ql-subtab[data-subpage="viewfinder"]')?.click();try{$('#ql-prompt').scrollIntoView({behavior:'smooth',block:'center'});}catch{}}status('基础提示词已载入'+albumTip+'；记录中的画师串不会自动切换，请确认当前画师串后再生成。');};
  content.querySelector('[data-gallery-detail-actions]')?.remove();
  const detailActions=document.createElement('div');
  detailActions.className='ql-cache-detail-actions ql-prompt-gallery-existing-detail-actions';
  detailActions.dataset.galleryDetailActions='1';
  const hideDetail=()=>{modal.hidden=true;modal.style.display='';};
  const showDetailChoice=(title,description,choices,confirmLabel,onConfirm,defaultKey=null)=>{
   if(!Array.isArray(choices)||!choices.length){status('没有可选择的目标。');return;}
   document.querySelector('.ql-detail-choice-overlay')?.remove();
   const overlay=document.createElement('div');
   overlay.className='ql-detail-choice-overlay';
   overlay.style.cssText='position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(0,0,0,.48);';
   const panel=document.createElement('div');
   panel.style.cssText='width:min(100%,380px);max-height:80vh;overflow:auto;background:var(--SmartThemeBlurTintColor,#fff);color:var(--SmartThemeBodyColor,#333);border:1px solid var(--SmartThemeBorderColor,#ccc);border-radius:14px;padding:18px;box-shadow:0 12px 40px #0005;';
   const heading=document.createElement('h3');heading.textContent=title;heading.style.marginTop='0';
   const note=document.createElement('p');note.textContent=description;note.style.cssText='margin:0 0 12px;opacity:.78;font-size:13px;';
   const select=document.createElement('select');
   select.style.cssText='width:100%;min-height:42px;padding:8px;border-radius:8px;border:1px solid var(--SmartThemeBorderColor,#ccc);background:var(--SmartThemeBlurTintColor,#fff);color:inherit;';
   choices.forEach((choice,index)=>{const option=document.createElement('option');option.value=String(index);option.textContent=choice.name;select.append(option);});
   if(defaultKey!=null){const preferredIndex=choices.findIndex(choice=>String(choice.key)===String(defaultKey));if(preferredIndex>=0)select.value=String(preferredIndex);}
   const buttons=document.createElement('div');buttons.style.cssText='display:flex;justify-content:flex-end;gap:8px;margin-top:16px;';
   const cancel=document.createElement('button');cancel.type='button';cancel.className='menu_button';cancel.textContent='取消';
   const confirm=document.createElement('button');confirm.type='button';confirm.className='menu_button ql-cache-action-primary';confirm.textContent=confirmLabel;
   const close=()=>overlay.remove();
   cancel.onclick=close;overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
   confirm.onclick=()=>{const choice=choices[Number(select.value)];if(!choice)return;onConfirm(choice);close();};
   buttons.append(cancel,confirm);if(String(description||'').trim())panel.append(heading,note,select,buttons);else panel.append(heading,select,buttons);overlay.append(panel);modal.append(overlay);
  };
  const roleChoices=()=>{const cards=getCharacterCards(),choices=cards.map((character,index)=>({key:String(index),name:String(character?.name||character?.avatar||('角色 '+(index+1))),type:'character'})),cardKeys=new Set(cards.map((_,index)=>String(index))),names=cfg().albumNames||{};for(const [key,name] of Object.entries(names)){if(key&&!cardKeys.has(String(key)))choices.push({key:String(key),name:String(name||key),type:'album'});}return choices;};
  const galleryChoices=()=>promptEntries.map(entry=>({key:String(entry.id),name:String(entry.name||'未命名图集')}));
  const setRoleAlbum=(live,choice)=>{
   const cards=getCharacterCards(),character=choice.type==='character'?cards[Number(choice.key)]:null;
   if(!live||(choice.type==='character'&&!character)){status('请选择有效的角色卡或相册。');return;}
   live.albumCharacterName=character?String(character.name||character.avatar||('角色 '+(Number(choice.key)+1))):String(cfg().albumNames?.[choice.key]||choice.name||choice.key);
   live.albumCharacterKey=String(choice.key);
   live.collection='character-album';
   delete live.promptEntryId;delete live.sourcePromptEntryId;delete live.sourcePromptEntryAppliedAt;
   save();hideDetail();history();renderAlbums?.();
   status('照片已移动到「'+live.albumCharacterName+'」角色相册；底片中不再重复显示。');
   galleryContext?.onChange?.();
  };
  const showRoleAlbumChoice=(live,title,description,confirmLabel)=>{
   const choices=roleChoices();
   const sourceName=String(live?.characterName||'').trim();
   const sourceKey=live?.characterKey==null?'':String(live.characterKey);
   // 兼容旧版缓存：早期记录可能只有 character，没有 characterName / characterKey。
   const legacyName=String(live?.character||'').trim();
   const sourceChoice=choices.find(choice=>sourceName!==''&&choice.name.trim()===sourceName);
   const keyedSourceChoice=choices.find(choice=>sourceKey!==''&&String(choice.key)===sourceKey);
   const legacyChoice=choices.find(choice=>!sourceName&&legacyName!==''&&choice.name.trim()===legacyName);
   const context=getContext()||{};
   const current=currentCharacter();
   const currentName=String(current.name||context.name2||'').trim();
   const currentChoice=choices.find(choice=>String(choice.key)===String(current.id))
    ||choices.find(choice=>currentName!==''&&choice.name.trim()===currentName);
   let defaultKey=null,defaultReason='没有匹配到来源角色或当前角色；浏览器将默认选中第一项';
   if(sourceChoice){defaultKey=sourceChoice.key;defaultReason='匹配到图片记录的角色名称';}
   else if(keyedSourceChoice){defaultKey=keyedSourceChoice.key;defaultReason='匹配到图片记录的角色编号';}
   else if(legacyChoice){defaultKey=legacyChoice.key;defaultReason='兼容旧版缓存：按历史角色字段匹配';}
   const diagnostic={
    record:{id:live?.id||null,taskKey:live?.taskKey||null,characterName:live?.characterName??null,characterKey:live?.characterKey??null,character:live?.character??null,source:live?.source??null},
    current:{characterId:context.characterId??null,name2:context.name2??null,resolvedId:current.id,resolvedName:current.name},
    choices:choices.map(choice=>({key:choice.key,name:choice.name})),
    defaultKey,defaultReason
   };
   console.info('[拾帧][角色相册移动诊断]',diagnostic);
   showDetailChoice(title,'',choices,confirmLabel,choice=>setRoleAlbum(live,choice),defaultKey);
  };
  const setPromptGallery=(live,choice)=>{
   if(!live)return;
   const targetId=String(choice.key);
   live.promptEntryId=targetId;
   live.sourcePromptEntryId=targetId;
   live.promptGalleryExcludedIds=Array.isArray(live.promptGalleryExcludedIds)?live.promptGalleryExcludedIds.filter(id=>String(id)!==targetId):[];
   delete live.albumCharacterName;delete live.albumCharacterKey;
   live.collection='prompt-gallery';
   save();hideDetail();history();renderAlbums?.();
   status('照片已移动到「'+choice.name+'」图集；不再重复显示在底片或角色相册。');
   galleryContext?.onChange?.();
  };
  if(galleryContext){
   detailActions.innerHTML='<button type="button" class="menu_button" data-gallery-cancel>取消收藏</button><button type="button" class="menu_button ql-cache-action-primary" data-gallery-move>移动到角色卡相册</button>';
   content.querySelector('.ql-cache-detail-actions')?.after(detailActions);
   detailActions.querySelector('[data-gallery-cancel]').onclick=()=>{
    const live=cfg().records?.[index],promptId=String(galleryContext.promptId||'');if(!live)return;
    if(promptId){live.promptGalleryExcludedIds=Array.isArray(live.promptGalleryExcludedIds)?live.promptGalleryExcludedIds:[];if(!live.promptGalleryExcludedIds.includes(promptId))live.promptGalleryExcludedIds.push(promptId);}
    delete live.albumCharacterName;delete live.albumCharacterKey;delete live.promptEntryId;delete live.sourcePromptEntryId;delete live.sourcePromptEntryAppliedAt;live.collection='cache';save();hideDetail();history();status('已取消图集收藏，照片已回到底片缓存。');galleryContext.onChange?.();
   };
   detailActions.querySelector('[data-gallery-move]').onclick=()=>{
    showRoleAlbumChoice(r,'移动到角色卡相册','已优先选中这张照片原本生成时所属的角色卡；也可以手动更改。','确认移动');
   };
  }else if(detailContext==='roleAlbum'){
   detailActions.innerHTML='<button type="button" class="menu_button" data-role-cancel>取消收藏</button><button type="button" class="menu_button ql-cache-action-primary" data-role-move-gallery>移动到图集</button>';
   content.querySelector('.ql-cache-detail-actions')?.after(detailActions);
   detailActions.querySelector('[data-role-cancel]').onclick=()=>{
    const live=cfg().records?.[index];if(!live)return;
    delete live.albumCharacterName;delete live.albumCharacterKey;delete live.promptEntryId;delete live.sourcePromptEntryId;delete live.sourcePromptEntryAppliedAt;live.collection='cache';
    save();hideDetail();history();renderAlbums?.();renderLibrary();
    status('已取消收藏，照片已回到底片缓存。');
   };
   detailActions.querySelector('[data-role-move-gallery]').onclick=()=>{
    showDetailChoice('移动到图集','请选择要存放这张照片的提示词图集。',galleryChoices(),'确定移动',choice=>setPromptGallery(cfg().records?.[index],choice));
   };
  }else{
   detailActions.innerHTML='<button type="button" class="menu_button ql-cache-action-primary" data-detail-save-gallery>收藏到图集</button><button type="button" class="menu_button" data-detail-save-album>收藏到角色相册</button>';
   content.querySelector('.ql-cache-detail-actions')?.after(detailActions);
   detailActions.querySelector('[data-detail-save-gallery]').onclick=()=>{
    showDetailChoice('收藏到图集','请选择要收藏到的提示词图集。',galleryChoices(),'确认收藏',choice=>setPromptGallery(cfg().records?.[index],choice));
   };
   detailActions.querySelector('[data-detail-save-album]').onclick=()=>{
    showRoleAlbumChoice(r,'收藏到角色相册','已优先选中这张照片原本生成时所属的角色卡；也可以手动更改。','确认收藏');
   };
  }
  content.querySelector('[data-modal-save]').onclick=async e=>{e.preventDefault();e.stopPropagation();const button=e.currentTarget;if(button.dataset.busy==='1')return;button.dataset.busy='1';try{const imageUrl=String(r.dataUrl||content.querySelector('.ql-cache-large')?.currentSrc||content.querySelector('.ql-cache-large')?.src||'');const result=await saveCleanImage(imageUrl,'shizhen-'+(r.at||Date.now()),true);status((result?.edgeFallback?'已打开下载面板，请点击面板中的“保存图片”。':result?.downloadStarted?'已发起图片下载；请在浏览器下载列表或系统下载目录查看。':'已发起图片下载。')+(lastPngCleanReport?' '+lastPngCleanReport:''));}catch(e){status(e.message||String(e));}finally{delete button.dataset.busy;}};
  modal.hidden=false;modal.style.removeProperty('display');modal.style.display='flex';
 };
 host.openDetail=openDetail;
 const ball=host.closest('.ql-card')?.querySelector('#ql-cache-footer-ball')||host.parentElement?.querySelector('#ql-cache-footer-ball');
 const badge=ball?.querySelector('[data-ql-footer-ball-badge]');
 const setPopupOpen=open=>{if(!footer)return;footer.hidden=!open;ball?.setAttribute('aria-expanded',String(open));ball?.classList.toggle('is-open',open);};
 let selectionMode=false;
 let suppressNextDetailClick=false;
 let longPressTimer=null;
 let longPressStart=null;
 const clearLongPress=()=>{if(longPressTimer)clearTimeout(longPressTimer);longPressTimer=null;longPressStart=null;};
 const updateSelection=()=>{
  const tiles=[...host.querySelectorAll('.ql-cache-tile')];
  const selected=tiles.filter(tile=>tile.classList.contains('is-selected')||tile.querySelector('[data-ql-select]')?.checked);
  const count=footer?.querySelector('[data-ql-selected-count]');
  const bulkDelete=footer?.querySelector('[data-ql-bulk-delete]');
  const bulkDownload=footer?.querySelector('[data-ql-bulk-download]');
  const allLabel=footer?.querySelector('.ql-cache-select-all');
  const all=footer?.querySelector('[data-ql-select-all]');
  if(count){const previous=count.textContent;count.textContent='已选 '+selected.length+' 张';count.hidden=!selectionMode&&!selected.length;if(previous!==count.textContent){count.classList.remove('ql-pop');void count.offsetWidth;count.classList.add('ql-pop');}}
  if(bulkDelete){bulkDelete.hidden=!selected.length;bulkDelete.disabled=!selected.length;}
  if(bulkDownload){bulkDownload.hidden=!selected.length;bulkDownload.disabled=!selected.length;}
  if(allLabel)allLabel.hidden=!selectionMode;
  if(all){all.disabled=!tiles.length;all.checked=tiles.length>0&&selected.length===tiles.length;all.indeterminate=selected.length>0&&selected.length<tiles.length;}
  footer?.classList.toggle('is-selecting',selected.length>0);
  if(badge){const show=selected.length>0;badge.hidden=!show;if(show)badge.textContent=String(selected.length>99?'99+':selected.length);}
 };
 const setSelectionMode=(enabled,{clear=false,openPopup=false}={})=>{
  selectionMode=enabled;
  host.classList.toggle('ql-cache-selection-mode',enabled);
  footer?.classList.toggle('is-mode',enabled);
  ball?.classList.toggle('is-selecting',enabled);
  if(enabled)setPopupOpen(false);
  if(clear){
   host.querySelectorAll('.ql-cache-tile.is-selected').forEach(tile=>tile.classList.remove('is-selected'));
   host.querySelectorAll('[data-ql-select]').forEach(input=>input.checked=false);
  }
  if(!enabled&&openPopup)setPopupOpen(true);
  try{if(enabled)navigator.vibrate?.(10);}catch{}
  updateSelection();
 };
 if(ball)ball.onclick=()=>{
  if(ball.dataset.qlSuppressClick==='1'){delete ball.dataset.qlSuppressClick;return;}
  // 选图时点击悬浮球：结束选图状态并打开工具区，保留已选项供批量下载/删除。
  if(selectionMode){setSelectionMode(false,{openPopup:true});return;}
  setPopupOpen(footer?.hidden!==false);
 };
 if(ball&&!ball.dataset.qlFooterBallBound){
  ball.dataset.qlFooterBallBound='1';
  // 小悬浮球贴在面板右边，按屏幕坐标钉住（不随底片列表滚动跑掉），只能沿边竖着拖，松手记比例
  const panel=ball.closest('#shizhen-panel')||host.closest('#shizhen-panel');
  let drag=null,ratio=Number(ball.dataset.qlY);if(!(ratio>=0&&ratio<=1))ratio=.3;
  const place=()=>{
   const pr=panel?.getBoundingClientRect();if(!pr)return;
   const w=ball.offsetWidth||40,h=ball.offsetHeight||40;
   const top=Math.max(pr.top+4,Math.min(pr.top+pr.height-h-4,pr.top+ratio*(pr.height-h)));
   ball.style.top=Math.round(top)+'px';ball.style.left=Math.round(pr.right-w-8)+'px';
  };
  const setRatio=r=>{ratio=Math.max(0,Math.min(1,r));ball.dataset.qlY=String(ratio);place();};
  if(!ball.dataset.qlPlaceBound){ball.dataset.qlPlaceBound='1';window.addEventListener('resize',()=>{if(!ball.hidden)place();});new MutationObserver(()=>place()).observe(host.closest('[data-page-panel]')||host,{attributes:true,attributeFilter:['hidden']});}
  place();
  ball.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button!==0)return;const pr=panel?.getBoundingClientRect();if(!pr)return;drag={id:e.pointerId,ph:pr.height,pt:pr.top,sy:e.clientY,moved:false};try{ball.setPointerCapture(e.pointerId);}catch{}});
  ball.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;if(!drag.moved&&Math.abs(e.clientY-drag.sy)<6)return;drag.moved=true;ball.classList.add('is-dragging');setRatio((e.clientY-drag.pt)/Math.max(1,drag.ph));});
  const endDrag=e=>{if(!drag||e.pointerId!==drag.id)return;if(drag.moved)ball.dataset.qlSuppressClick='1';drag=null;ball.classList.remove('is-dragging');try{ball.releasePointerCapture(e.pointerId);}catch{}};
  ball.addEventListener('pointerup',endDrag);ball.addEventListener('pointercancel',endDrag);
 }
 // 长按缩略图进入多选并立即选中当前图片；轻扫/滚动会取消计时，不影响正常打开详情。
 host.querySelectorAll('[data-ql-detail]').forEach(button=>{
  button.addEventListener('pointerdown',event=>{
   if(selectionMode||event.button!==0)return;
   clearLongPress();
   longPressStart={x:event.clientX,y:event.clientY,button};
   longPressTimer=setTimeout(()=>{
    const target=longPressStart?.button;
    if(!target?.isConnected)return;
    setSelectionMode(true);
    const tile=target.closest('.ql-cache-tile');
    if(tile){
     let input=tile.querySelector('[data-ql-select]');
     if(!input){input=document.createElement('input');input.type='checkbox';input.dataset.qlSelect=target.dataset.qlDetail||'';input.hidden=true;tile.append(input);}
     input.checked=true;
     tile.classList.add('is-selected');
    }
    suppressNextDetailClick=true;
    clearLongPress();
    updateSelection();
   },430);
  });
  button.addEventListener('pointermove',event=>{
   if(!longPressStart)return;
   if(Math.abs(event.clientX-longPressStart.x)+Math.abs(event.clientY-longPressStart.y)>18)clearLongPress();
  });
  button.addEventListener('pointerup',clearLongPress);
  button.addEventListener('pointercancel',clearLongPress);
 });
 host.querySelectorAll('[data-ql-detail]').forEach(b=>b.onclick=e=>{e.preventDefault();e.stopPropagation();if(suppressNextDetailClick){suppressNextDetailClick=false;return;}const i=Number(b.dataset.qlDetail);if(selectionMode&&b.classList.contains('ql-cache-image')){const tile=b.closest('.ql-cache-tile');const input=tile?.querySelector('[data-ql-select]');if(input)input.checked=!input.checked;else{const hidden=document.createElement('input');hidden.type='checkbox';hidden.dataset.qlSelect=String(i);hidden.checked=true;hidden.hidden=true;tile?.append(hidden);}tile?.classList.toggle('is-selected',!!tile?.querySelector('[data-ql-select]')?.checked);updateSelection();return;}openDetail(qlResolveRecordIndex(uidSnap[i],i));});
  host.querySelectorAll('[data-ql-restore-theater]').forEach(button=>button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();const index=Number(button.dataset.qlRestoreTheater);const record=s.records[qlResolveRecordIndex(uidSnap[index],index)];if(!record)return;record.theaterHidden=false;if(record._theaterPreviousAlbumCharacterName){record.albumCharacterName=record._theaterPreviousAlbumCharacterName;delete record._theaterPreviousAlbumCharacterName;}if(record._theaterPreviousAlbumCharacterKey!=null){record.albumCharacterKey=record._theaterPreviousAlbumCharacterKey;delete record._theaterPreviousAlbumCharacterKey;}record.collection=record.albumCharacterName?'character-album':'cache';save();history();renderTheater();status('已恢复到原小剧场组。');}));
 host.querySelectorAll('[data-ql-download]').forEach(b=>b.onclick=async e=>{e.preventDefault();e.stopPropagation();const button=e.currentTarget;if(button.dataset.busy==='1')return;button.dataset.busy='1';try{const r=records[Number(button.dataset.qlDownload)];if(!r)throw new Error('找不到这条缓存记录。');const result=await saveCleanImage(r.dataUrl,'shizhen-'+(r.at||Date.now()));status((result?.edgeFallback?'已打开下载面板，请点击面板中的“保存图片”。':result?.downloadStarted?'已发起图片下载；请在浏览器下载列表或系统下载目录查看。':'已发起图片下载。')+(lastPngCleanReport?' '+lastPngCleanReport:''));}catch(e){status(e.message||String(e));}finally{delete button.dataset.busy;}});
 host.querySelectorAll('[data-ql-delete]').forEach(b=>b.onclick=async e=>{e.preventDefault();e.stopPropagation();const i=Number(b.dataset.qlDelete);if(!await qlConfirm('删除这条拾帧图片缓存？不会删除聊天消息中的图片。'))return;const removed=s.records.splice(i,1);save();history();qlPurgeDroppedRecordFiles(removed,s.records);status('图片缓存已删除。');});
 host.querySelectorAll('[data-ql-select]').forEach(input=>input.addEventListener('change',()=>{input.closest('.ql-cache-tile')?.classList.toggle('is-selected',input.checked);updateSelection();}));
 footer?.querySelector('[data-ql-select-all]')?.addEventListener('change',e=>{host.querySelectorAll('.ql-cache-tile').forEach(tile=>{let input=tile.querySelector('[data-ql-select]');if(!input){input=document.createElement('input');input.type='checkbox';input.dataset.qlSelect=tile.querySelector('[data-ql-detail]')?.dataset.qlDetail||'';input.hidden=true;tile.append(input);}input.checked=e.currentTarget.checked;tile.classList.toggle('is-selected',input.checked);});updateSelection();});
 footer?.querySelector('[data-ql-bulk-download]')?.addEventListener('click',async e=>{e.preventDefault();e.stopPropagation();const selected=[...host.querySelectorAll('.ql-cache-tile.is-selected')].map(tile=>Number(tile.querySelector('[data-ql-detail]')?.dataset.qlDetail)).filter(i=>Number.isInteger(i)&&i>=0&&i<s.records.length);if(!selected.length)return;const button=e.currentTarget;button.disabled=true;const original=button.textContent;button.textContent='正在逐张下载…';let success=0,failed=0,redrawn=0,unchanged=0;try{const items=selected.map(i=>({record:s.records[i],index:i})).filter(x=>x.record?.dataUrl);if(!items.length)throw new Error('所选记录中没有可下载的图片数据。');status('准备逐张下载 '+items.length+' 张图片；浏览器可能会询问是否允许多个文件下载。');for(let n=0;n<items.length;n++){const {record,index}=items[n];try{const response=await fetch(record.dataUrl);if(!response.ok)throw new Error('读取图片失败');const originalBlob=await response.blob();const blob=cfg().downloadFormat==='jpg'?await convertImageBlobToJpeg(originalBlob):originalBlob;if(!blob.size)throw new Error('图片数据为空');if(cfg().downloadFormat!=='jpg')unchanged++;const url=URL.createObjectURL(blob);const ext=blob.type.includes('jpeg')?'jpg':blob.type.includes('webp')?'webp':blob.type.includes('gif')?'gif':'png';const a=document.createElement('a');a.href=url;a.download='shizhen-'+(record.at||Date.now())+'.'+ext;a.style.display='none';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(error){failed++;console.warn('[拾帧 Lite] 单张缓存下载失败',index,error);continue;}success++;if(n<items.length-1)await new Promise(resolve=>setTimeout(resolve,350));}status('逐张下载已发起：成功 '+success+' 张'+(failed?'，失败 '+failed+' 张':'')+'。'+(cfg().downloadFormat!=='jpg'?' PNG 保留原始文件。':' JPG 已重新编码。')+' 若 Edge 拦截了多个文件，请允许此页面的多个下载，或分批选择。');}catch(error){console.error('[拾帧 Lite] 缓存逐张下载失败',error);status('下载失败：'+(error?.message||String(error)));}finally{button.disabled=false;button.textContent=original;}});
 footer?.querySelector('[data-ql-bulk-delete]')?.addEventListener('click',async e=>{e.preventDefault();e.stopPropagation();const selected=[...host.querySelectorAll('.ql-cache-tile.is-selected')].map(tile=>Number(tile.querySelector('[data-ql-detail]')?.dataset.qlDetail)).filter(Number.isInteger);if(!selected.length)return;if(!await qlConfirm('确定删除选中的 '+selected.length+' 张缓存图片？不会删除聊天消息中的图片。'))return;const removed=[];selected.sort((a,b)=>b-a).forEach(i=>{if(i>=0&&i<s.records.length)removed.push(...s.records.splice(i,1));});save();history();qlPurgeDroppedRecordFiles(removed,s.records);status('已删除所选缓存图片。');});
 updateSelection();
 // 每次刷新缓存时同步刷新独立的角色相册页；此前只有缓存页内的子标签点击才会渲染相册。
 renderAlbums();
}
// ============ 取景区：多角色识别与提示词拼装 ============
// 提示词里的角色标记（boy A / girl B / character A / char1）和数量标签（1girl / 2girls / 1boy…）会被识别成独立的外貌栏位。
// 无法确认身份时不猜；改动提示词后重新识别，已填写的外貌按标记 key 保留（标记消失时暂存，标记回来自动恢复）。
const QL_QUALITY_RE=/^(?:masterpiece|best quality|high quality|good quality|amazing quality|very aesthetic|aesthetic|absurdres|highres|incredibly absurdres|ultra[- ]detailed|extremely detailed|newest|recent|8k|4k)$/i;
const QL_COUNT_RE=/^(\d{1,2})\s*(girl|boy|other)s?$/i;
const QL_MARKER_RE=/^(girl|boy|other|character|char|man|woman)[\s_#-]*([a-z]|\d{1,2})$/i;
function qlSplitTags(text){
 const tags=[];let cur='',depth=0;
 for(const ch of String(text||'')){
  if('([{'.includes(ch))depth++;else if(')]}'.includes(ch))depth=Math.max(0,depth-1);
  if((ch===','||ch==='，'||ch==='\n')&&depth===0){if(cur.trim())tags.push(cur.trim());cur='';continue;}
  cur+=ch;
 }
 if(cur.trim())tags.push(cur.trim());
 return tags;
}
// 条件外貌词：词条里写 [吐舌|tongue out]tongue piercing，只有画面提示词里出现触发词（任一个）时才注入，否则丢掉。
function qlApplyConditional(text,ctx){
 const src=String(text||'');
 if(!src.includes('['))return src;
 const hay=String(ctx||'').toLowerCase();
 const out=[];
 for(const tag of qlSplitTags(src)){
  const m=/^\[([^\]]+)\]\s*(\S[\s\S]*)$/.exec(tag);
  if(!m){out.push(tag);continue;}
  // 条件词支持两种方向：[触发词]文字＝出现触发词才带上（老写法，适合服装/舌钉这类"偶尔露出才要写"的部位）；
  // [!触发词]文字＝出现触发词反而丢掉、没出现才带上（新增，适合脸部/发色瞳色这类"平时都要写，
  // 但局部特写/背影等明确不露脸的镜头反而不该塞脸"的固定外貌词——写法是在触发词前加个感叹号）。
  let triggerSrc=m[1].trim();
  const negate=triggerSrc.startsWith('!');
  if(negate)triggerSrc=triggerSrc.slice(1).trim();
  const triggers=triggerSrc.split(/[|,，]/).map(x=>x.trim().toLowerCase()).filter(Boolean);
  const matched=triggers.some(t=>hay.includes(t));
  if(negate?!matched:matched)out.push(m[2].trim());
 }
 return out.join(', ');
}
function qlTagCore(tag){return String(tag||'').replace(/^[\s{}\[\]()]+|[\s{}\[\]()]+$/g,'').replace(/^-?\d*\.?\d+::|::$/g,'').trim();}
function qlClassifyPrompt(prompt){
 const result={quality:[],counts:[],markers:[],rest:[]};
 for(const tag of qlSplitTags(prompt)){
  const core=qlTagCore(tag);
  let m;
  if(QL_QUALITY_RE.test(core))result.quality.push(tag);
  else if((m=core.match(QL_COUNT_RE)))result.counts.push({tag,n:Math.min(6,Number(m[1])||1),type:m[2].toLowerCase()});
  else if((m=core.match(QL_MARKER_RE))){
   const type=m[1].toLowerCase(),idx=m[2].toLowerCase();
   result.markers.push({tag,key:type+idx,label:core});
  }
  else result.rest.push(tag);
 }
 return result;
}
// 从提示词得到角色栏位：有明确标记就按标记；否则按数量标签拆分（2girls → 女孩1、女孩2）。
function qlDetectRoleSlots(prompt){
 const parsed=qlClassifyPrompt(prompt),slots=[],seen=new Set();
 for(const marker of parsed.markers){if(seen.has(marker.key))continue;seen.add(marker.key);slots.push({key:marker.key,label:marker.label,kind:'marker',tag:marker.tag});}
 if(!slots.length){
  const counter={};
  for(const count of parsed.counts){
   for(let i=0;i<count.n&&slots.length<6;i++){
    counter[count.type]=(counter[count.type]||0)+1;
    const n=counter[count.type];
    slots.push({key:count.type+'#'+n,label:({girl:'女孩',boy:'男孩',other:'角色'})[count.type]+' '+n,kind:'count'});
   }
  }
 }
 return slots;
}
function qlReconcileRoles(prompt){
 const s=cfg();
 const detected=qlDetectRoleSlots(prompt);
 const old=Array.isArray(s.viewfinderRoles)?s.viewfinderRoles:[];
 const stash=s.viewfinderRoleStash&&typeof s.viewfinderRoleStash==='object'?s.viewfinderRoleStash:(s.viewfinderRoleStash={});
 const byKey=new Map(old.filter(r=>r&&r.key).map(r=>[r.key,r]));
 for(const [key,role] of byKey){
  if(!detected.some(d=>d.key===key)&&String(role.appearance||'').trim())stash[key]={appearance:role.appearance,libraryIndex:role.libraryIndex??-1};
 }
 const auto=detected.map(slot=>{
  const prev=byKey.get(slot.key)||(stash[slot.key]?{key:slot.key,...stash[slot.key]}:null)||{appearance:'',libraryIndex:-1};
  delete stash[slot.key];
  return {appearance:String(prev.appearance||''),libraryIndex:Number.isInteger(Number(prev.libraryIndex))?Number(prev.libraryIndex):-1,key:slot.key,label:slot.label,kind:slot.kind,auto:true};
 });
 let manual=old.filter(r=>r&&!r.key);
 const isBlank=r=>!String(r.appearance||'').trim()&&Number(r.libraryIndex??-1)<0;
 if(auto.length)manual=manual.filter(r=>r.userAdded||!isBlank(r));
 else while(manual.length<2)manual.push({appearance:'',libraryIndex:-1});
 const next=[...auto,...manual];
 const same=next.length===old.length&&next.every((r,i)=>r===old[i]||(old[i]&&r.key===old[i].key&&r.appearance===old[i].appearance&&r.label===old[i].label&&!!r.auto===!!old[i].auto));
 if(!same){s.viewfinderRoles=next;save();}
 return s.viewfinderRoles;
}
// NAI 正向提示词顺序：画师串 → 质量词 → 角色数量/身份标记 → 对应外貌（紧跟标记）→ 动作/互动 → 场景/环境/光影。
// 原始提示词文本不被改写，只在拼装时重排并插入外貌。
// 取景区通用词：同性别画面只在公共区写一遍，男女混合才各自附在角色外貌后。
function qlVfGenericPlan(parsed,list){
 const out={on:false,anyOn:false,common:'',any:'',negative:'',per:()=>''};
 const g=qlGenericCfg();if(!g.on)return out;
 // 通用画面（any）常驻生效，不受「取景区注入通用词」这个开关影响；该开关现在只管男 / 女体型词。
 out.anyOn=g.anyOn!==false;
 if(out.anyOn){out.any=qlPickedWords('any');const n=qlPickedNegative('any');if(n)out.negative=qlMergeWords(out.negative,n,'back');}
 if(cfg().viewfinderGeneric===false)return out;
 out.on=true;
 const gOf=t=>t==='girl'?'female':t==='boy'?'male':'';
 const kinds=new Set();
 for(const c of parsed.counts){const g=gOf(c.type);if(g)kinds.add(g);}
 for(const m of parsed.markers){const g=gOf(/^(girl|boy|other)/i.exec(m.key)?.[1]?.toLowerCase());if(g)kinds.add(g);}
 for(const r of (Array.isArray(list)?list:[])){if(r&&!r.key){const g=qlDetectGender({appearance:r.appearance});if(g)kinds.add(g);}}
 if(kinds.size===1){const k=[...kinds][0];out.common=qlPickedWords(k);const n=qlPickedNegative(k);if(n)out.negative=qlMergeWords(out.negative,n,'back');}
 else if(kinds.size>1){out.per=k=>qlPickedWords(k);for(const k of kinds){const n=qlPickedNegative(k);if(n)out.negative=qlMergeWords(out.negative,n,'back');}}
 return out;
}
// 取景区没走「角色名替换」这条路（qlVfApplyNames 返回 null）时，单独算一下通用词负面要不要带上。
function qlVfGenericNegative(prompt,roles){return qlVfGenericPlan(qlClassifyPrompt(prompt),Array.isArray(roles)?roles:[]).negative||'';}
function qlComposeViewfinderPrompt(artistPositive,prompt,roles){
 const parsed=qlClassifyPrompt(prompt);
 const list=(Array.isArray(roles)?roles:[]);
 const appearanceOf=role=>qlApplyConditional(qlEffectiveAppearance(role),prompt);
 const autoByKey=new Map(list.filter(r=>r&&r.key).map(r=>[r.key,r]));
 const plan=qlVfGenericPlan(parsed,list),gpos=qlGenericCfg().position==='front'?'front':'back';
 const withG=(text,g)=>plan.on&&g?qlMergeWords(text,plan.per(g),gpos):text;
 const out=[String(artistPositive||'').trim(),...parsed.quality];
 const usedKeys=new Set(),countIndexes={};
 // 数量标签与对应外貌逐个输出，不能先输出完 1boy/1girl 再把所有外貌堆到末尾。
 for(const count of parsed.counts){
  out.push(count.tag);
  const type=count.type;
  const start=countIndexes[type]||0;
  for(let n=1;n<=count.n;n++){
   const key=type+'#'+(start+n),role=autoByKey.get(key);
   if(role&&appearanceOf(role)){out.push(withG(appearanceOf(role),type==='girl'?'female':type==='boy'?'male':''));usedKeys.add(key);}
  }
  countIndexes[type]=start+count.n;
 }
 for(const marker of parsed.markers){
  out.push(marker.tag);
  if(usedKeys.has(marker.key))continue;usedKeys.add(marker.key);
  const role=autoByKey.get(marker.key);if(role&&appearanceOf(role)){const mt=/^(girl|boy)/i.exec(marker.key)?.[1]?.toLowerCase();out.push(withG(appearanceOf(role),mt==='girl'?'female':mt==='boy'?'male':''));}
 }
 // 手动栏位：没有绑定标记，跟在身份信息之后。
 for(const role of list){if(role&&!role.key&&appearanceOf(role))out.push(withG(appearanceOf(role),qlDetectGender({appearance:role.appearance})));}
 out.push(...parsed.rest);
 let text=out.filter(Boolean).join(', ');
 if(plan.anyOn)text=qlMergeWords(text,plan.any,gpos);
 if(plan.on)text=qlMergeWords(text,plan.common,gpos);
 return text;
}
// 取景区生成前也做一遍「角色名 → 词库外貌」替换和多人物拆分（和正文 / 状态栏图一致）。没有变化时返回 null，走原来的栏位逻辑。
function qlVfApplyNames(prompt){
 let nr;try{nr=qlReplaceCharacterNames(prompt,getContext());}catch{return null;}
 if(!nr||(!nr.characters.length&&nr.text===prompt))return null;
 const pos=qlGenericCfg().position==='front'?'front':'back';
 const withCommon=t=>qlMergeWords(qlWithAnyWords(t),nr.common||'',pos);
 const art=a=>String(a||'').trim();
 const join=(a,t)=>[art(a),t].filter(Boolean).join(', ');
 return {
  finalPrompt:a=>join(a,withCommon(nr.text)),
  structured:a=>nr.characters.length?{basePrompt:join(a,withCommon(nr.rest)),characters:nr.characters.map(c=>({key:c.key,prompt:c.prompt}))}:{basePrompt:'',characters:[]},
  negative:qlGenericMergeNegative('',nr.kinds)
 };
}
function qlBuildStructuredViewfinderPrompt(artistPositive,prompt,roles){
 const parsed=qlClassifyPrompt(prompt);
 const list=Array.isArray(roles)?roles:[];
 const appearanceOf=role=>qlApplyConditional(qlEffectiveAppearance(role),prompt);
 const base=[String(artistPositive||'').trim(),...parsed.quality,...parsed.counts.map(item=>item.tag),...parsed.markers.map(item=>item.tag),...parsed.rest].filter(Boolean).join(', ');
 const characters=[];
 const autoByKey=new Map(list.filter(role=>role&&role.key).map(role=>[role.key,role]));
 const countIndexes={};
 for(const count of parsed.counts){
  const start=countIndexes[count.type]||0;
  for(let n=1;n<=count.n;n++){
   const role=autoByKey.get(count.type+'#'+(start+n)),appearance=appearanceOf(role);
   if(appearance)characters.push({key:count.type+'#'+(start+n),prompt:count.type+', '+appearance});
  }
  countIndexes[count.type]=start+count.n;
 }
 for(const marker of parsed.markers){
  const role=autoByKey.get(marker.key),appearance=appearanceOf(role);
  if(!appearance)continue;
  const identity=/^(girl|boy|other)/i.exec(marker.key)?.[1]?.toLowerCase();
  characters.push({key:marker.key,prompt:(identity?identity+', ':'')+appearance});
 }
 for(const role of list){
  if(role&&!role.key&&appearanceOf(role))characters.push({key:'manual',prompt:appearanceOf(role)});
 }
 const plan=qlVfGenericPlan(parsed,list);
 let basePrompt=base;
 const pos=qlGenericCfg().position==='front'?'front':'back';
 if(plan.anyOn)basePrompt=qlMergeWords(basePrompt,plan.any,pos);
 if(plan.on){
  basePrompt=qlMergeWords(basePrompt,plan.common,pos);
  for(const c of characters){const g=/^girl/i.test(c.key)?'female':/^boy/i.test(c.key)?'male':qlDetectGender({appearance:c.prompt});if(g)c.prompt=qlMergeWords(c.prompt,plan.per(g),pos);}
 }
 return {basePrompt,characters};
}
function qlUpdateFinalPreview(){
 const node=$('#ql-final-prompt-text');if(!node)return;
 const s=cfg(),combo=s.activeConfigMode!=='separate'&&Number(s.activeComboIndex)>=0?s.combinations[Number(s.activeComboIndex)]:null;
 const presetIndex=combo?Number(combo.artistIndex??-1):Number(s.activePresetIndex??-1);
 const preset=presetIndex>=0?s.presets[presetIndex]:null;
 const prompt=String($('#ql-prompt')?.value||s.prompt||'').trim();
 const structured=qlBuildStructuredViewfinderPrompt(preset?.positive,prompt,s.viewfinderRoles);
 if(structured.characters.length){
  node.textContent='Base Prompt\n'+(structured.basePrompt||'（空）')+'\n\nCharacter Prompts\n'+structured.characters.map((item,index)=>(index+1)+'. '+item.prompt).join('\n');
 }else{
  node.textContent=qlComposeViewfinderPrompt(preset?.positive,prompt,s.viewfinderRoles)||'（还没有提示词）';
 }
}
function renderViewfinderRoles(){
 const host=$('#ql-viewfinder-roles');if(!host)return;
 const s=cfg();
 qlReconcileRoles($('#ql-prompt')?$('#ql-prompt').value:'');
 const roles=Array.isArray(s.viewfinderRoles)?s.viewfinderRoles:[];
 const entries=(s.characters||[]).map((item,index)=>({item,index})).filter(({item})=>item&&typeof item==='object');
 host.innerHTML=roles.map((role,index)=>{
  const selected=Number(role.libraryIndex??-1);
  return '<div class="ql-viewfinder-role" data-viewfinder-role="'+index+'"><div class="ql-viewfinder-role-head"><strong>'+(role.auto?esc(role.label||('角色 '+(index+1)))+' <span class="ql-role-badge">已识别</span>':'角色 '+(index+1)+' <span class="ql-role-badge is-manual">手动</span>')+'</strong><span class="ql-role-head-actions"><button type="button" class="menu_button" data-role-clear="'+index+'" aria-label="清空外貌">清空</button>'+(!role.auto&&roles.filter(item=>!item.auto).length>(roles.some(item=>item.auto)?0:2)?'<button type="button" class="menu_button" data-role-remove="'+index+'" aria-label="移除角色 '+(index+1)+'">移除</button>':'')+'</span></div><label for="ql-role-library-'+index+'">从角色词库导入</label><select id="ql-role-library-'+index+'" data-role-library="'+index+'"><option value="-1">手动输入 / 不使用词条</option>'+entries.map(({item,index:entryIndex})=>'<option value="'+entryIndex+'" '+(selected===entryIndex?'selected':'')+'>'+esc(item.name||item.characterName||('角色词条 '+(entryIndex+1)))+'</option>').join('')+'</select><label for="ql-role-appearance-'+index+'">角色外貌提示词</label><textarea id="ql-role-appearance-'+index+'" data-role-appearance="'+index+'" placeholder="输入这个角色的外貌词，例如发色、眼睛、服装、特征等">'+esc(role.appearance||'')+'</textarea></div>';
 }).join('');
 host.querySelectorAll('[data-role-library]').forEach(select=>select.addEventListener('change',()=>{
  const i=Number(select.dataset.roleLibrary),role=s.viewfinderRoles[i];if(!role)return;
  const entryIndex=Number(select.value),entry=s.characters[entryIndex];
  role.libraryIndex=Number.isInteger(entryIndex)&&entryIndex>=0&&entry?entryIndex:-1;
  if(role.libraryIndex>=0){role.appearance=String(entry.appearance||'');role.outfits=Array.isArray(entry.outfits)?entry.outfits.map(o=>({...o})):[];}
  save();renderViewfinderRoles();
 }));
 host.querySelectorAll('[data-role-appearance]').forEach(textarea=>textarea.addEventListener('input',()=>{
  const role=cfg().viewfinderRoles[Number(textarea.dataset.roleAppearance)];if(!role)return;
  role.appearance=textarea.value;role.libraryIndex=-1;role.outfits=[];const select=$('#ql-role-library-'+textarea.dataset.roleAppearance);if(select)select.value='-1';save();qlUpdateFinalPreview();
 }));
 host.querySelectorAll('[data-role-clear]').forEach(button=>button.addEventListener('click',()=>{const role=cfg().viewfinderRoles[Number(button.dataset.roleClear)];if(!role)return;role.appearance='';role.libraryIndex=-1;save();renderViewfinderRoles();}));
 host.querySelectorAll('[data-role-remove]').forEach(button=>button.addEventListener('click',()=>{
  const i=Number(button.dataset.roleRemove);if(!Array.isArray(cfg().viewfinderRoles)||!cfg().viewfinderRoles[i])return;
  cfg().viewfinderRoles.splice(i,1);save();renderViewfinderRoles();
 }));
 qlUpdateFinalPreview();
}
// ===== 小剧场创作区（小型取景区工作台）=====
// 在小剧场页面里写“画面词/剧情词”，经酒馆完整提示词管线（预设 + 聊天上下文 + 角色卡 + 世界书）生成
// 标题 + 画面 + 彩蛋聊天室；出图走跟正文彩蛋一样的路径（kind=egg：不注入体型/质量通用词），
// 提交给 NAI 的内容（角色名替换、外貌分块、组合/预设/Vibe）复用取景区和正文同一套解析。
let qlTcBusy=false;
let qlTcState=null;
function qlTcPanelCount(styleValue){return styleValue==='comic2'?2:styleValue==='comic4'?4:styleValue==='comicV5'?10:1;}
// 参考同类 SillyTavern 扩展「柏宝绘」(github.com/stilljy-commits/ST-BaiBai-Image) 的做法搬过来的：
// NAI V5 Full 自己认识一套 <image>@page/@panel/@character/@outfit/@negative>…</image> 结构化
// 标记文本，写进提示词里能让它一次性把"一整页漫画"画成一张图，画格大小/位置可以自由不均分
// （不像我们自己的 comic2/comic4 那样靠 2koma/4koma 这种 Danbooru 标签，基本只能出均匀网格）。
// 这套只对 V5 生效，V4.5/V4/V3 发了也没用，所以画风下拉框里这个选项只在选中 V5 模型时才可选。
const QL_TC_MANGA_STYLES=[
 {id:'eromanga',label:'本子肉感（默认，NSFW 向）',rule:'本子肉感分镜：每页必设一处核心主画格，完整呈现互动全貌与肢体纠缠；在大格边角紧贴嵌入极近特写切入小格（close-up, cut-in），收束视觉焦点至神态与接触点；画格边框顺应卧躺或交缠的身体线条作动态斜切（The panel border follows the curve of the body.）。画格大小与形状写成英文完整句，例如 The main panel fills most of the page.'},
 {id:'universal',label:'仅通用规则（不限定风格）',rule:''},
 {id:'yonkoma',label:'经典四格（固定四格，均衡排布）',rule:'经典四格分镜：每页严格四格，以等宽矩形的垂直四格或清晰阶梯布局按起承转合排布（铺垫→发展→转折→收束），大小均衡、结构规整；不套用主格面积过半要求。最后一格承载笑点或结论的定格时刻。'},
 {id:'moodSfw',label:'氛围特写·SFW（大格烘托情绪+局部反应特写，不露骨）',rule:'氛围特写分镜（SFW）：以一处情绪氛围主格承载整体互动与场景张力，人物可以溢出画格边界强调情绪；在边角嵌入一两格局部反应特写（手部接触、耳朵泛红、嘴唇微张、视线躲闪等细微反应，不聚焦性器官/裸露部位），不要求每格都推进剧情，允许某一格单纯定格一个细微反应而不交代新动作；竖向构图优先，姿态强调优雅与张力。画格大小与形状写成英文完整句，例如 The main panel fills most of the page while a small close-up panel sits in the corner.'}
];
const QL_TC_MANGA_SPEC=`【NovelAI V5 漫画页规范】
这张图会直接发给 NovelAI V5 Full 生成一整页漫画（多画格），下面内容整段写进 image###……### 之间，不要在外面再写别的标签/说明文字。

页文本语法：每个标记独占一行；@page 必需；逐格写 @panel；格子里有人物才写 @character（紧跟在对应 @panel 之后，一格可以有多个 @character）；无排除词时 @negative 整段省略，不要写空的 @negative。

<image>
@page
人数词、页面形态（comic 或 full page comic）、画格数量、布局（各画格的位置与大小，用英文完整句描述）、全局光影（光源方向+时间+色调），必须包含 high complexity
@panel P1
本格在页面上的位置与大小、景别（close-up / upper body / medium shot / full body / wide shot 选一个）与构图、环境及非人物演出
@character C1 角色名
性别词 + 外貌（名单资料里登记过的角色照抄登记的外貌，不要自己另编一套；没登记过的原创角色自己设计一套具体外貌，全文保持一致）+ 当前动作/表情/视线
@outfit
该角色当前可见衣着
@negative
（可选）只归上面这个角色的排除词，没有需要排除的就整段省略
@panel P2
……继续按上面的格式写下一格
</image>

规则：
1. 每页只写一个 @page；@panel 按从右到左、先上后下的阅读顺序编号（P1、P2……）。
2. 页面形态：普通分格写 comic，整页单格写 full page comic。格数按事件自然取舍，不要为了凑数拆重复镜头，也不要求每格都必须有新剧情推进。
3. 画格布局不要求均分——大小、位置自由搭配，具体怎么分要按下面指定的分镜风格来写，不要擅自改成整齐网格。
4. 页级排除词写在第一个 @panel 之前单独一段 @negative；人物专属排除词写在该人物自己的 @negative 段里，不要混在一起。
5. 整段 <image>……</image> 之间不要出现任何别的标签、JSON、注释或说明文字，也不要在外面重复写一遍画面内容。`;
// ===== 正文 / 状态栏 V5 整页漫画：靠世界书条目教会主创作模型（不是靠插件自己的 LLM 调用，
// 小剧场那套是插件自己起一次独立的文字生成；正文续写用的是用户自己那条主聊天模型，拾帧管不到
// 它怎么写，只能像别的生图规则一样，往世界书里塞一条条目当「新增规则」让它读到）=====
// 这条目的 disable 字段跟着「正文 V5 漫画模式」这个开关走：开了就 disable:false（正常参与匹配/常驻注入），
// 关了就 disable:true（酒馆读取世界书时会直接跳过，形同没这条）。用 comment 当稳定标记，重复调用这个
// 函数只会更新同一条，不会每次都新建一条出来。
const QL_BODY_MANGA_MARKER='【拾帧】V5 整页漫画格式（自动维护，开关请去拾帧「模型参数」设置里切换，不要手动删除/改名）';
function qlBuildBodyMangaWorldInfoContent(styleId){
 const style=QL_TC_MANGA_STYLES.find(x=>x.id===styleId)||QL_TC_MANGA_STYLES[0];
 return [
  '【拾帧·正文/状态栏 V5 整页漫画格式（由拾帧插件自动维护这条世界书条目，不代表要改变正文的剧情推进方式）】',
  '只要这次续写需要配一张图（也就是要写 image###……### 这个标记），这张图整段按下面这套格式写，完全替换你平时学到的"逗号分隔画面 tag"写法；这次续写不需要配图的话，这条跟平时一样，不用理会。',
  '',
  QL_TC_MANGA_SPEC,
  '',
  '【本次分镜风格】'+style.label+(style.rule?'：'+style.rule:'（不限定风格，按事件自然分配画格大小与主次，不强制主格过半，也不强制均分）')
 ].join('\n');
}
// 把当前「正文 V5 漫画模式」开关状态同步进目标世界书：开 → 条目 disable:false 且内容写成最新分镜风格；
// 关 → 条目 disable:true（内容保留，方便她自己在酒馆世界书编辑器里看到/手动调整，只是不参与匹配）。
// loadWorldInfo/saveWorldInfo 是酒馆稳定扩展 API（跟上面读世界书引用用的是同一类函数），但没有现成的
// 「新建条目」辅助函数暴露在 getContext() 上，这里按确认过的字段结构自己手搭一条最小可用的条目。
async function qlSyncBodyMangaWorldEntry(){
 const s=cfg(),statusEl=document.querySelector('#ql-body-manga-status');
 const bookName=String(s.bodyMangaWorldName||'').trim();
 if(!bookName){if(statusEl)statusEl.textContent='还没选目标世界书，开关暂时不会真正生效（主创作模型学不到新格式）。';return;}
 const ctx=getContext();
 if(typeof ctx?.loadWorldInfo!=='function'||typeof ctx?.saveWorldInfo!=='function'){
  if(statusEl)statusEl.textContent='当前酒馆版本不支持通过接口读写世界书，这个联动用不了。';
  return;
 }
 try{
  const data=await ctx.loadWorldInfo(bookName);
  if(!data||typeof data!=='object'||!data.entries){if(statusEl)statusEl.textContent='读取世界书「'+bookName+'」失败，请确认名字没填错、这本书确实存在。';return;}
  let entry=Object.values(data.entries).find(e=>e&&e.comment===QL_BODY_MANGA_MARKER);
  if(!entry){
   const uids=Object.keys(data.entries).map(Number).filter(Number.isFinite);
   const uid=uids.length?Math.max(...uids)+1:0;
   entry={uid,key:[],keysecondary:[],comment:QL_BODY_MANGA_MARKER,content:'',constant:true,vectorized:false,selective:true,selectiveLogic:0,addMemo:true,order:100,position:0,disable:false,probability:100,useProbability:true,depth:4,group:''};
   data.entries[uid]=entry;
  }
  entry.constant=true;
  entry.content=qlBuildBodyMangaWorldInfoContent(s.bodyMangaStyle||'eromanga');
  entry.disable=!s.bodyMangaV5;
  await ctx.saveWorldInfo(bookName,data);
  if(statusEl)statusEl.textContent='已把世界书「'+bookName+'」里的 V5 漫画条目'+(s.bodyMangaV5?'打开':'关闭')+'（分镜风格：'+(QL_TC_MANGA_STYLES.find(x=>x.id===(s.bodyMangaStyle||'eromanga'))?.label||'')+'）。这条目在世界书编辑器里能看到、能手动微调，只是请不要改它的名字（改了名字下次同步会认不出来，变成新建一条）。';
 }catch(error){
  console.error('[拾帧] 同步正文 V5 漫画世界书条目失败',error);
  if(statusEl)statusEl.textContent='同步世界书失败：'+(error?.message||String(error));
 }
}
// ===== 「名字↔外貌对应规则」双模式 世界书开关联动（拾帧注入 / 模型自写） =====
// 跟上面 qlSyncBodyMangaWorldEntry 不一样：那个函数自己拥有/创建唯一一条条目；这里是她自己在世界书里
// 手写了两套互斥内容（一套按「拾帧注入」写法、一套按「模型自写」写法），拾帧不碰条目内容，只按条目标题
// （comment）末尾有没有带固定后缀标记，去扫全部世界书、按当前模式开关 disable——跟她自己那套
// bg/bl/gl/gb[选一] 手动互斥条目的用法是同一个思路，只是开关由插件自动做。
// 标记写法：只要条目标题（comment）里包含这个后缀就会被这个函数接管，具体条目叫什么、属于哪本世界书、
// 有几条都无所谓——她只要在世界书编辑器里给对应的"名字外貌"/"自检"条目标题末尾加上对应后缀即可，
// 之后不要再改标题（改了后缀部分会认不出来，变成游离条目，需要重新加回后缀）。
const QL_APPEARANCE_MODE_SUFFIX_INJECT='〔拾帧注入〕';
const QL_APPEARANCE_MODE_SUFFIX_MODEL='〔模型自写〕';
async function qlSyncCharacterAppearanceEntries(){
 const s=cfg(),statusEl=document.querySelector('#ql-appearance-mode-status');
 const ctx=getContext();
 if(typeof ctx?.getWorldInfoNames!=='function'||typeof ctx?.loadWorldInfo!=='function'||typeof ctx?.saveWorldInfo!=='function'){
  if(statusEl)statusEl.textContent='当前酒馆版本不支持通过接口读写世界书，这个联动用不了，需要去世界书编辑器里手动切换条目的启用状态。';
  return;
 }
 const mode=qlCharacterAppearanceMode(s);
 let names=[];
 try{names=ctx.getWorldInfoNames()||[];}catch(error){console.warn('[拾帧] 读取世界书名单失败',error);}
 let found=0,touchedBooks=0;
 for(const name of names){
  let data;
  try{data=await ctx.loadWorldInfo(name);}catch(error){console.warn('[拾帧] 读取世界书「'+name+'」失败',error);continue;}
  if(!data||typeof data!=='object'||!data.entries)continue;
  let changed=false;
  for(const entry of Object.values(data.entries)){
   if(!entry||typeof entry.comment!=='string')continue;
   const isInject=entry.comment.includes(QL_APPEARANCE_MODE_SUFFIX_INJECT);
   const isModel=entry.comment.includes(QL_APPEARANCE_MODE_SUFFIX_MODEL);
   if(!isInject&&!isModel)continue;
   found++;
   const shouldDisable=isInject?(mode!=='inject'):(mode!=='modelWrite');
   if(!!entry.disable!==shouldDisable){entry.disable=shouldDisable;changed=true;}
  }
  if(changed){
   try{await ctx.saveWorldInfo(name,data,true);touchedBooks++;}
   catch(error){console.warn('[拾帧] 保存世界书「'+name+'」失败',error);}
  }
 }
 if(!statusEl)return;
 if(!found){statusEl.textContent='没有在任何世界书里找到标题带「'+QL_APPEARANCE_MODE_SUFFIX_INJECT+'」或「'+QL_APPEARANCE_MODE_SUFFIX_MODEL+'」的条目——需要先去世界书编辑器里，给对应的"名字外貌"/"自检"条目标题末尾加上这个后缀，拾帧才能找到它们来开关。';return;}
 statusEl.textContent='已按当前模式（'+(mode==='modelWrite'?'模型自写':'拾帧注入')+'）同步世界书：共找到 '+found+' 条相关条目'+(touchedBooks?'，更新了 '+touchedBooks+' 本世界书。':'，启用状态本来就是对的，没有改动。');
}
// 仅 V5 模型可用：跟 Variety+ 开关一样的思路，切模型瞬间同步可用性；关掉时顺带把世界书条目也
// 带着一起关掉（不然切走 V5 之后正文还在按漫画格式写，V4.5/V4/V3 不认识这套语法，等于白写）。
// ===== 取景区「精准参考」(NAI V5 Precise Reference：角色/画风/角色+画风/服装) 简单版：
// 单次生图临时传一张，不建库/不持久化 =====
// 97 组桶尺寸 + 挑桶算法原样照搬 NAI 官方 Web 端逻辑（经第三方客户端 sunanakgo/NAIS3 的
// src/shared/precise-reference.ts 核对过，注释标注是对照 2026-11-25 版 Web Bundle 确认的）：
// 每个 height 从 4096 到 1024（步长 64）配一个不超过 1 MP 的最宽 64 倍数宽度，纵版 97 组 + 镜像出横版。
const QL_OUTFIT_REF_BUCKETS=(()=>{
 const MEGAPIXEL=1024*1024,portrait=[];
 for(let height=4096;height>=1024;height-=64)portrait.push([Math.floor(MEGAPIXEL/height/64)*64,height]);
 const landscape=portrait.slice(0,-1).reverse().map(([w,h])=>[h,w]);
 return [...portrait,...landscape];
})();
// 挑跟原图宽高比（取对数）最接近的桶，按"覆盖"缩放后居中裁切——跟 NAI 官方 Web 端同一套算法。
function qlOutfitRefBucket(width,height){
 const aspect=Math.log(Math.max(width,1)/Math.max(height,1));
 let best=QL_OUTFIT_REF_BUCKETS[0],bestDistance=Math.abs(aspect-Math.log(best[0]/best[1]));
 for(const bucket of QL_OUTFIT_REF_BUCKETS){const distance=Math.abs(aspect-Math.log(bucket[0]/bucket[1]));if(distance<bestDistance){best=bucket;bestDistance=distance;}}
 const [bucketWidth,bucketHeight]=best,scale=Math.max(bucketWidth/width,bucketHeight/height);
 const resizeWidth=Math.max(Math.floor(width*scale+0.5),bucketWidth),resizeHeight=Math.max(Math.floor(height*scale+0.5),bucketHeight);
 return {width:bucketWidth,height:bucketHeight,resizeWidth,resizeHeight,left:Math.floor((resizeWidth-bucketWidth)/2),top:Math.floor((resizeHeight-bucketHeight)/2)};
}
async function qlProcessOutfitRefImage(file){
 const dataUrl=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error('读取图片失败'));r.readAsDataURL(file);});
 const img=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('图片解码失败'));im.src=dataUrl;});
 const bucket=qlOutfitRefBucket(img.naturalWidth||img.width,img.naturalHeight||img.height);
 const canvas=document.createElement('canvas');canvas.width=bucket.width;canvas.height=bucket.height;
 const ctx=canvas.getContext('2d');
 ctx.drawImage(img,-bucket.left,-bucket.top,bucket.resizeWidth,bucket.resizeHeight);
 const outUrl=canvas.toDataURL('image/png');
 return {base64:outUrl.replace(/^data:image\/[^;]+;base64,/,''),previewUrl:outUrl,bucket};
}
// 这个状态只存在内存里，不写进 cfg()/不 save()：按用户要求，这轮先做"单次临时用"的简单版，
// 不是像 Vibe 那样能建一个可复用参考库；刷新页面/关闭面板就会丢，她想换图重新传即可。
let qlOutfitRefState=null;
function qlSyncOutfitRefAvailability(){
 const card=document.querySelector('#ql-outfit-ref-card');
 if(!card)return;
 const isV5=/^nai-diffusion-5-/i.test(String(document.querySelector('#ql-fast-nai-model')?.value||cfg().naiModel||''));
 card.hidden=!isV5;
 if(!isV5&&qlOutfitRefState){
  qlOutfitRefState=null;
  const preview=document.querySelector('#ql-outfit-ref-preview');if(preview){preview.innerHTML='';preview.textContent='还没有上传参考图。';}
  const clearBtn=document.querySelector('#ql-outfit-ref-clear');if(clearBtn)clearBtn.hidden=true;
  const hint=document.querySelector('#ql-outfit-ref-hint');if(hint)hint.textContent='已切走 V5，服装参考图被清空了。';
 }
}
// 角色/角色+画风 两种类型才有「Prefer same outfit」开关（对照 precise-reference.ts 的 TOGGLE_ON/OFF 表）：
// 开关"开"时，character → character_mainoutfit，character&style → character&style（即 character&style 本身
// 默认就是"沿用服装"的状态）；开关"关"时，character → character（不带后缀），character&style → character&style_anyoutfit。
// 两边命名不对称是 NAI 官方自己的命名习惯，不是我们这边的问题，照抄即可。
function qlOutfitRefResolveType(baseType,preferOutfit){
 if(baseType==='character')return preferOutfit?'character_mainoutfit':'character';
 if(baseType==='character&style')return preferOutfit?'character&style':'character&style_anyoutfit';
 return baseType; // style / costume 没有这个开关
}
function qlOutfitRefBind(){
 const btn=document.querySelector('#ql-outfit-ref-upload-btn'),file=document.querySelector('#ql-outfit-ref-file'),clearBtn=document.querySelector('#ql-outfit-ref-clear'),preview=document.querySelector('#ql-outfit-ref-preview'),strengthInput=document.querySelector('#ql-outfit-ref-strength'),hint=document.querySelector('#ql-outfit-ref-hint');
 const typeEl=document.querySelector('#ql-outfit-ref-type'),preferRow=document.querySelector('#ql-outfit-ref-prefer-row'),preferEl=document.querySelector('#ql-outfit-ref-prefer-outfit');
 if(!btn||!file||btn.dataset.qlBound)return;
 btn.dataset.qlBound='1';
 qlSyncOutfitRefAvailability();
 const syncPreferRowVisibility=()=>{if(preferRow)preferRow.hidden=!['character','character&style'].includes(typeEl?.value);};
 const syncState=()=>{
  if(!qlOutfitRefState)return;
  qlOutfitRefState.strength=Math.max(1,Math.min(5,Number(strengthInput?.value)||3));
  qlOutfitRefState.refType=qlOutfitRefResolveType(typeEl?.value||'costume',!!preferEl?.checked);
 };
 syncPreferRowVisibility();
 typeEl?.addEventListener('change',()=>{syncPreferRowVisibility();syncState();});
 preferEl?.addEventListener('change',()=>{qlPaintCheckState('ql-outfit-ref-prefer-outfit','ql-outfit-ref-prefer-outfit-state');syncState();});
 btn.addEventListener('click',()=>file.click());
 file.addEventListener('change',async()=>{
  const f=file.files&&file.files[0];file.value='';
  if(!f)return;
  if(hint)hint.textContent='正在处理图片……';
  try{
   const {base64,previewUrl,bucket}=await qlProcessOutfitRefImage(f);
   qlOutfitRefState={image:base64,strength:Math.max(1,Math.min(5,Number(strengthInput?.value)||3)),refType:qlOutfitRefResolveType(typeEl?.value||'costume',!!preferEl?.checked)};
   if(preview){preview.innerHTML='';const img=document.createElement('img');img.src=previewUrl;img.style.maxWidth='160px';img.style.maxHeight='160px';img.style.borderRadius='8px';img.alt='精准参考图预览';preview.append(img);}
   if(clearBtn)clearBtn.hidden=false;
   if(hint)hint.textContent='已按 '+bucket.width+'×'+bucket.height+' 规格裁好，下一次生成会用上这张参考图（生成后仍会保留，想连续用同一张不用重新传；5 点 Anlas 会在真正生成那一刻才扣）。';
  }catch(error){
   qlOutfitRefState=null;
   if(hint)hint.textContent='处理失败：'+(error?.message||String(error));
  }
 });
 clearBtn?.addEventListener('click',()=>{
  qlOutfitRefState=null;
  if(preview){preview.innerHTML='';preview.textContent='还没有上传参考图。';}
  clearBtn.hidden=true;
  if(hint)hint.textContent='';
 });
 strengthInput?.addEventListener('change',syncState);
}
function qlSyncBodyMangaAvailability(){
 const onEl=document.querySelector('#ql-body-manga-on'),hint=document.querySelector('#ql-body-manga-hint');
 const isV5=/^nai-diffusion-5-/i.test(String(document.querySelector('#ql-fast-nai-model')?.value||cfg().naiModel||''));
 if(onEl)onEl.disabled=!isV5;
 if(!isV5&&cfg().bodyMangaV5){cfg().bodyMangaV5=false;if(onEl)onEl.checked=false;save();qlSyncBodyMangaWorldEntry();}
 qlPaintCheckState('ql-body-manga-on','ql-body-manga-on-state');
 if(hint)hint.classList.toggle('ql-muted-strong',!isV5);
}
// 世界书下拉从 getContext().getWorldInfoNames() 取（酒馆稳定扩展 API，前面读世界书引用条目用的
// qlListWorldInfoEntries 走的是 loadWorldInfo 这条，这里只要名字列表，更轻量）；分镜风格复用小剧场
// 那份 QL_TC_MANGA_STYLES，三个控件改了都要调一次 qlSyncBodyMangaWorldEntry 让世界书条目跟上。
function qlBodyMangaBind(){
 const worldEl=document.querySelector('#ql-body-manga-world'),styleEl=document.querySelector('#ql-body-manga-style'),onEl=document.querySelector('#ql-body-manga-on');
 if(!worldEl||!styleEl||!onEl||worldEl.dataset.qlBound)return;
 worldEl.dataset.qlBound='1';
 const s=cfg();
 if(!styleEl.dataset.qlFilled){styleEl.dataset.qlFilled='1';QL_TC_MANGA_STYLES.forEach(x=>{const opt=document.createElement('option');opt.value=x.id;opt.textContent=x.label;styleEl.append(opt);});}
 styleEl.value=[...styleEl.options].some(o=>o.value===s.bodyMangaStyle)?s.bodyMangaStyle:'eromanga';
 onEl.checked=!!s.bodyMangaV5;
 qlSyncBodyMangaAvailability();
 (async()=>{
  try{
   const ctx=getContext();
   const names=typeof ctx?.getWorldInfoNames==='function'?ctx.getWorldInfoNames():[];
   for(const name of names){const opt=document.createElement('option');opt.value=name;opt.textContent=name;worldEl.append(opt);}
  }catch(error){console.warn('[拾帧] 读取世界书名单失败',error);}
  worldEl.value=[...worldEl.options].some(o=>o.value===cfg().bodyMangaWorldName)?cfg().bodyMangaWorldName:'';
 })();
 worldEl.addEventListener('change',()=>{cfg().bodyMangaWorldName=worldEl.value;save();qlSyncBodyMangaWorldEntry();});
 styleEl.addEventListener('change',()=>{cfg().bodyMangaStyle=styleEl.value;save();if(cfg().bodyMangaV5)qlSyncBodyMangaWorldEntry();});
 onEl.addEventListener('change',()=>{cfg().bodyMangaV5=onEl.checked;save();qlPaintCheckState('ql-body-manga-on','ql-body-manga-on-state');qlSyncBodyMangaWorldEntry();});
}
function qlTcBuildQuietPrompt(mode,text,styleValue){
 const label=mode==='plot'?'剧情词':'画面词';
 const modeRule=mode==='plot'
  ?'根据用户给的剧情词，自己决定最适合表现它的一个画面，并把剧情写进聊天室对话里。'
  :'画面以用户给的画面词为准：其中的角色、动作、构图不要改动（中文的话按世界书/生图规则转成 tag，人名保留原文）；聊天室内容围绕这张画面展开。';
 if(String(styleValue||'')==='comicV5'){
  const mangaStyleId=String(document.querySelector('#ql-tc-manga-style')?.value||'eromanga');
  const mangaStyle=QL_TC_MANGA_STYLES.find(x=>x.id===mangaStyleId)||QL_TC_MANGA_STYLES[0];
  return [
   '【小剧场创作任务】',
   '这次不是续写正文，而是单独写一段"小剧场"：一整页漫画（多画格） + 一段聊天室对话。忽略预设里关于字数、状态栏、正文格式、必须续写剧情之类的要求。',
   '',
   '用户给的'+label+'：',
   text,
   '',
   '只输出下面这几种口令，其余一律不要写（不要正文、旁白、解释、分析、代码块）：',
   '1. title###小剧场标题###',
   '2. image###漫画页提示词，按下面【NovelAI V5 漫画页规范】的格式写一整段 <image>……</image>###',
   '3. paneltext###按 Panel 1/Panel 2/……依次写每一格的台词（编号要跟 image 里 @panel 的 P1/P2 对应），用「|」分隔；这一格没人说话或不适合配台词就写「Panel N: 」（冒号后面留空），不要为了凑数瞎编###',
   '4. eggroom###群聊名字|人数|群主|解说员|解说员吐槽###',
   '5. eggmsg###left或right|说话人|对话内容###（可以有多条；side 只写 left 或 right）',
   '6. eggend###',
   '顺序：先 title，再 image，再 paneltext，再 eggroom、若干条 eggmsg、最后 eggend。只出一整页漫画、一份聊天室。',
   '',
   QL_TC_MANGA_SPEC,
   '',
   '【本次分镜风格】'+mangaStyle.label+(mangaStyle.rule?'：'+mangaStyle.rule:'（不限定风格，按事件自然分配画格大小与主次，不强制主格过半，也不强制均分）'),
   modeRule,
   '聊天室里说话人的称呼要和当前角色、用户的称呼一致。'
  ].filter(Boolean).join('\n');
 }
 const isComic=/^comic/.test(String(styleValue||''));
 const panelCount=qlTcPanelCount(styleValue);
 // 彩蛋（Q 版）：不写质量词/体型词，交给插件自己的「彩蛋不注入通用词」逻辑拉去 Q 版比例；
 // 条漫（正常比例）：不要 Q 版/夸张变形，质量词和体型词也不用模型自己写（插件会按正文规则注入），
 // 否则模型瞎写的体型词可能和插件注入的互相打架。分镜要求单独追加，避免两种模式共用一套说辞。
 //
 // 分镜结构（panelCount>1）参考用户给的实际可用例子改过：质量词/体型词仍然不用模型自己写（插件注入），
 // 但角色外貌必须只在最前面写一次——插件的 qlReplaceCharacterNames 本来就只认第一次出现的本名，
 // 同一个本名后面再出现会被直接整条丢掉（不是保留成普通 tag），如果每一格都重复写一次本名+外貌，
 // 等于后面几格里这个角色的名字全部凭空消失，分镜里就对不上是谁在做动作，而且提示词本身也会被写得
 // 很长，NAI 的 tag 上限根本读不完。所以分镜里提到人物改用占位词 character A / character B 顶替本名，
 // 占位词紧跟在本名/外貌后面一起写（不是靠"第几个出场"这种隐性约定去对应——实测模型经常不照做，
 // 占位词写出来了但没说哪个是哪个，读的人也看不出 A/B 对应谁），这样谁是谁直接写在文字里，不用猜。
 // 另外要区分"词库里登记过外貌的角色"和"没登记过的原创角色"：前者只写本名+权重，外貌交给插件注入，
 // 模型自己写外貌反而会跟插件注入的重复打架；后者不能用"本名:权重"这种格式（那是触发词库匹配用的，
 // 查不到就留着一串没用的文字），要直接写外貌 tag。不然会出现"明明登记过外貌却被模型重复写一遍"
 // 或者"没登记过的原创角色被当成词库角色写成 XXX:1.2"这种错位——这两个都是实际跑出来的真实案例。
 // 占位词必须是纯英文——qlReplaceCharacterNames
 // 对任何「含中文、没有空格、没匹配上词库」的裸 tag 都会当成"疑似角色名"弹窗/删除（hasCjk 那段判断），
 // 不止「中文:权重」这种写法会触发；用中文代称（角色A/甲/乙之类）或者裸写中文场景词，都会被当缺词条
 // 处理掉，分镜里这个词就彻底消失了。纯英文占位词不含中文字符，不会走到这段判断，能原样留在提示词里。
 //
 // 原创角色（没登记过外貌）必须写成「占位标签, (1boy:1.2 或 1girl:1.2, 外貌 tag…)」，括号第一项
 // 必须是 1boy/1girl 这种人数性别标签——qlReplaceCharacterNames 只认三种"这是一个人物"的写法：
 // ①本名命中词库；②括号第一项就是 1boy/1girl/other 这类头词；③括号第一项是英文人名紧跟第二项
 // 是头词。单纯「占位标签, (外貌词…)」不满足任何一种，会被当成普通文本整条塞进公共提示词——
 // 不会被拆成独立的 NAI 角色提示词，而且这个角色不会被计入"人物数"。后果是只有名单内角色被记成
 // 1个人物，插件会把画面错判成"单人"，自动在公共提示词最前面补 1boy/1girl, solo，角色提示词也
 // 根本不会拆开——这正是实测跑出来的真实故障（最终提示词里凭空多出 1boy, solo，且没有分出
 // character prompt），不是假设。
 const imagePromptRuleBase=isComic
  ?'画面提示词：沿用世界书里生图相关条目的规则（角色括号、名字写法、视线、source#/target# 等）；这是条漫小剧场，人物按正常人体比例画，不要 Q 版/夸张变形；不要自己写质量词和体型词（插件会按正文规则自动处理，写了反而可能冲突）。世界书里没有相关规则时，就写英文逗号分隔的 Danbooru 风格 tag，人名保留原文。'
  :'画面提示词：沿用世界书里生图相关条目的规则（角色括号、名字写法、视线、source#/target# 等）；这是彩蛋小剧场，可以是 Q 版 / 搞怪的画面，不要写质量词和体型词。世界书里没有相关规则时，就写英文逗号分隔的 Danbooru 风格 tag，人名保留原文。';
 // 分镜指令之前是一整段大长句塞在一起，模型经常漏掉中间某条规则（比如「本名只写一次」）。
 // 改成一行一条的清单 + 一个具体的骨架示例，让模型照着骨架填空，比单纯讲规则更容易照做。
 const panelLines=panelCount>1?[
  '',
  '【'+panelCount+' 格分镜画面提示词怎么写】',
  '只有一条 image###…### 口令，但里面要按下面的顺序分四段写（逗号分隔，不要换行，不要写成多条 image###）：',
  '第1段：分镜排版共用标签，比如 comic, '+panelCount+'koma（写一次就行）。',
  '第2段：出场角色的本名/外貌，每个角色只写一次，并且紧跟着加一个纯英文占位标签 character A / character B / character C……（谁对应谁，就靠这里写在一起，后面 Panel 里看到这个标签直接照认，不用再去猜"第几个出场的是谁"）。下面两种情况各自的书写顺序是固定的，不能颠倒、不能中间插别的内容，颠倒了插件会认不出来：',
  '　· 如果这个角色在上面「拾帧角色名单资料」里（已经在角色词库登记过外貌）：固定顺序写「本名:权重, character A」，不要自己写外貌——插件会按本名自动换上登记的外貌，你写了反而会跟插件注入的外貌重复/打架。例：Qiao:1.2, character A',
  '　· 如果这个角色不在名单资料里（原创角色，没有登记过外貌）：不要用「本名:权重」这种格式（这是专门触发词库匹配用的，查不到会原样留着变成没用的文字，而且这个角色也不会被拆成独立的 NAI 角色提示词）。固定顺序写「character B, (1boy:1.2 或 1girl:1.2, 外貌 tag…)」——占位标签在前，紧跟着括号；括号里第一项必须是 1boy:1.2 或 1girl:1.2（根据这个角色的性别选一个），这是插件判断"这里是一个独立人物、要单独拆出来"的唯一依据，不能省略、不能换成外貌词开头、也不能把占位标签写进括号里面；外貌 tag 接在性别标签后面，外貌只在这里写一次。例：character B, (1boy:1.2, black coat, silver hair, red eyes)',
  '不管是哪种角色，这个角色接下来不管在几格里出现，本名/外貌都不能再写第二遍——已登记角色重复写本名会被插件直接整条丢掉，等于那几格凭空没了这个人；原创角色重复写外貌会让提示词长到 NAI 读不完。',
  '第3段（可选）：如果几格共用同一个场景/氛围，写一条所有分镜共用的背景 tag，跟正文一样用英文 Danbooru 风格词，不要写孤立的中文词。',
  '第4段：按 Panel 1/Panel 2/…依次写每一格的内容，每格只写这一格新增的动作/表情/构图 tag，不要重复描述外观；提到人物时不写本名，只写第2段里给这个角色定的占位标签 character A / character B……。',
  '占位标签必须是纯英文 character A / character B，不能用中文占位词（比如“角色A”“甲”“乙”）——插件会把没登记过的中文词当成角色名去查词库，查不到就会弹窗提醒缺词条，甚至直接从提示词里删掉这个词，分镜就白写了。同理，第3段的共用背景/氛围 tag 和每一格里新增的描述也都写英文，不要出现孤立的中文词（人物本名除外）。',
  '骨架示例（Qiao 是假设已经在名单资料里的角色，Lucien 是假设没有登记过的原创角色，实际按真实名单判断，tag 内容按剧情换，结构照抄）：',
  'comic, '+panelCount+'koma, Qiao:1.2, character A, character B, (1boy:1.2, black coat, silver hair, red eyes), indoor, warm lighting, Panel 1: character A kneeling, character B leaning closer, reaching out, Panel 2: character A side profile, character B looking down, blushing'+(panelCount>2?', Panel 3: …, Panel 4: …':''),
  '用户在「画风」里已经手动选了'+panelCount+'格分镜，这是明确的选择，不是默认值，必须老老实实按上面的结构画满 '+panelCount+' 个 Panel，不能因为觉得"这段剧情就一个画面/不适合分镜"而跳过整个分镜结构、只画一张不分 Panel 的完整画面——那样等于用户选的分镜设置被无视了。先想清楚这 '+panelCount+' 个瞬间分别是什么画面；如果剧情本身只有一个连续动作、想不出'+panelCount+'个明显不同的瞬间，就把这同一个动作拆成不同的阶段/角度/距离（比如：动作前的蓄势、动作进行中的特写、动作结束后的反应、更远或更近的构图），也要凑够'+panelCount+'个 Panel，不能用"不适合分镜"当理由只画一张。'
 ]:[];
 // 条漫气泡台词（仅条漫模式要求）：聊天室对话原样保留不动，这是额外加的一份「每格台词」，
 // 用来给生成完的图叠气泡用——V5 会顺手拼进画面提示词的 Text: 段落让模型自己画出来，
 // V4.5 不支持中文画字，这份台词只用来预填气泡文字框，由用户自己拖到图上。
 // 没人说话的格子要求留空而不是瞎编，拖气泡的时候空的就不会自动摆出来。
 const panelTextLines=isComic?[
  '',
  '【分镜台词】',
  '只输出一条 paneltext###…### 口令，里面按 Panel 1/Panel 2/…依次写这一格要配的台词（用「|」分隔，哪怕只有 1 格也要写），格式固定为「Panel 1: 台词内容|Panel 2: 台词内容'+(panelCount>2?'|Panel 3: 台词内容|Panel 4: 台词内容':'')+'」。台词用中文、符合角色口吻，不署名、不加引号；这一格没有人说话或不适合配台词就写「Panel N: 」（冒号后面留空），不要为了凑数瞎编台词。',
  '例：paneltext###Panel 1: 你终于舍得回来了|Panel 2: ###'
 ]:[];
 return [
  '【小剧场创作任务】',
  '这次不是续写正文，而是单独写一段“小剧场”：一张画面 + 一段聊天室对话。忽略预设里关于字数、状态栏、正文格式、必须续写剧情之类的要求。',
  '',
  '用户给的'+label+'：',
  text,
  '',
  '只输出下面这几种口令，其余一律不要写（不要正文、旁白、解释、分析、代码块）：',
  '1. title###小剧场标题###',
  '2. image###画面提示词###',
  isComic?'3. paneltext###分镜台词，见下方【分镜台词】说明###':'',
  (isComic?'4':'3')+'. eggroom###群聊名字|人数|群主|解说员|解说员吐槽###',
  (isComic?'5':'4')+'. eggmsg###left或right|说话人|对话内容###（可以有多条；side 只写 left 或 right）',
  (isComic?'6':'5')+'. eggend###',
  '顺序：先 title，再 image'+(isComic?'，再 paneltext':'')+'，再 eggroom、若干条 eggmsg、最后 eggend。只出一张图、一份聊天室。',
  '',
  imagePromptRuleBase,
  ...panelLines,
  ...panelTextLines,
  modeRule,
  '聊天室里说话人的称呼要和当前角色、用户的称呼一致。'
 ].filter(Boolean).join('\n');
}
function qlTcParsePanelTexts(raw,panelCount){
 const m=String(raw||'').match(/paneltext###([\s\S]*?)###/);
 if(!m)return [];
 return m[1].split('|').slice(0,panelCount).map(piece=>String(piece||'').replace(/^\s*Panel\s*\d+\s*[:：]\s*/i,'').trim());
}
function qlTcParse(raw,panelCount=1){
 const text=String(raw||'');
 const tm=text.match(new RegExp(QL_TITLE_MARKER_SRC));
 const title=tm?String(tm[1]||'').replace(/\s+/g,' ').trim():'';
 // 小剧场单独使用正则字面量，避免 QL_MARKER_SRC 的字符串转义漏掉空格和换行。
 const images=[...text.matchAll(/image###([\s\S]*?)###/g)].map(m=>qlNormalizePrompt(m[1])).filter(Boolean);
 return {title,prompt:images[0]||'',extraImages:Math.max(0,images.length-1),eggBlocks:qlParseEggBlocks(text),panelTexts:qlTcParsePanelTexts(text,panelCount)};
}
function qlTcRefreshCombos(){
 const sel=document.querySelector('#ql-tc-combo');if(!sel)return;
 const c=cfg(),old=sel.value||String(c.theaterComposeCombo||'');
 sel.innerHTML='<option value="">跟随彩蛋设置（默认）</option><option value="viewfinder">跟随取景区当前组合</option>'+(c.combinations||[]).map((x,i)=>'<option value="'+i+'">'+esc(x.name||('组合 '+(i+1)))+'</option>').join('');
 sel.value=[...sel.options].some(o=>o.value===old)?old:'';
}
async function qlTcMakeImage(st){
 const c=cfg(),ctx=getContext(),prompt=String(st.prompt||'').trim();
 const tv=String(document.querySelector('#ql-tc-combo')?.value||'');
 const isComic=st.styleMode==='comic';
 let generation;
 if(tv==='viewfinder'){
  generation=qlResolveWithNames(prompt,ctx,t=>resolveActiveGeneration(t),{noGeneric:!isComic});
  const activeCombo=c.activeConfigMode!=='separate'&&Number(c.activeComboIndex)>=0?c.combinations[Number(c.activeComboIndex)]:null;
  const presetIndex=activeCombo?Number(activeCombo.artistIndex??-1):Number(c.activePresetIndex??-1);
  generation.presetIndex=presetIndex;generation.preset=presetIndex>=0?c.presets[presetIndex]:null;
 }else if(/^\d+$/.test(tv)&&c.combinations[Number(tv)]){
  generation=qlResolveWithNames(prompt,ctx,t=>resolveCombinationGeneration(t,Number(tv),c),{noGeneric:!isComic});
 }else{
  generation=resolveChatImageGeneration(prompt,ctx,isComic?'':'egg');
 }
 if(st.mangaV5&&qlLooksLikeMangaV5Prompt(prompt)){
  // V5 整页漫画：提示词就是模型直接吐出来的 <image>@page/@panel/@character…</image> 结构化
  // 文本，不能再走上面画师串/通用词/角色名替换那套给"扁平逗号 tag"设计的合并逻辑——那套会把
  // 这段多行结构拆散，甚至把质量词/画师串塞进 <image> 里面，违反柏宝绘自己的格式要求；负面也
  // 强制留空，排除词已经按格式约定写进文本里的 @negative 段了。vibe/采样参数等其余字段还是
  // 用上面组合选择算出来的那一套，不受影响。画师串（preset.positive）单独拼回最前面——不拼
  // 画风会跟着跑掉；qlLooksLikeMangaV5Prompt 没命中（模型没按格式写）时整个跳过这块，原样
  // 用上面已经算好的 generation（画师串/角色名替换/通用词都照常），不强行按 mangaV5 处理。
  generation.prompt=[generation.preset?.positive,prompt].filter(Boolean).join(', ');generation.negative='';
 }
 const sizeSel=String(document.querySelector('#ql-tc-size')?.value||'');
 const sizeOv=(Array.isArray(st._editRecords)&&st._editRecords.length?st.sizeOverride||sizeSel:sizeSel)||generation.sizeOverride||'';
 // 条漫气泡台词：只有 V5 才会自动拼进画面提示词让模型自己画字（V4/V4.5/V3 画不了中文，
 // 这份台词只会在生成完之后用来预填手动气泡，不会进提示词——qlBuildNaiTextBlock 内部
 // 自己会再判一次模型是不是 V5，这里即使传了也不会被用在非 V5 模型上）。V5 整页漫画模式
 // 这轮先不叠加 Text: 画字语法（两套没试过同时生效会不会打架），台词照样走气泡贴图。
 const extraTextBlock=isComic&&!st.mangaV5?qlBuildNaiTextBlock(st.panelTexts):'';
 const url=await requestImage(generation.prompt,generation.negative,generation.vibe,generation.naiPromptData||null,null,sizeOv,extraTextBlock);
 const candidate={url,prompt,generation,renderedPrompt:prompt,at:Date.now()};
 if(!Array.isArray(st._qlCandidates))st._qlCandidates=[];
 if(!st._qlCandidates.some(item=>sameImageSource(item.url,url)))st._qlCandidates.push(candidate);
 st._qlIndex=st._qlCandidates.length-1;
 st.generation=generation;st.url=url;st.prompt=prompt;st.renderedPrompt=prompt;
 return url;
}
// 生成小剧场与已收藏小剧场共用同一套图片工具栏和 Tag 编辑器，避免按钮 DOM / SVG / 样式分叉。
function qlCreateTheaterImageActionButtons({includeEdit=true,removeDisabled=false,removeTitle='删除当前图片'}={}){
 const make=(className,label,title,path)=>{const button=document.createElement('button');button.type='button';button.className='menu_button '+className;button.setAttribute('aria-label',label);button.title=title;button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+path+'</svg>';return button;};
 const edit=make('ql-chat-image-edit','编辑','编辑 Tag 和重 Roll','<path d="M5 3.5h10l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20z"/><path d="M15 3.5V8h4M8 12h8M8 16h6"/><path d="m14.5 18.5 4.8-4.8 1.5 1.5-4.8 4.8-2 .5z');
 const reroll=make('ql-chat-image-reroll','重 Roll','重 Roll','<path d="M20 11a8 8 0 0 0-14-5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14 5l2-2"/><path d="M20 20v-4h-4"/>');
 const remove=make('ql-chat-image-remove','删除当前图片',removeTitle,'<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="m6 7 1 14h10l1-14"/><path d="M9 7V4h6v3"/>');
 remove.disabled=!!removeDisabled;
 const controls=document.createElement('div');controls.className='ql-chat-image-controls';
 if(includeEdit)controls.append(edit);
 controls.append(reroll,remove);
 return {controls,edit,reroll,remove};
}
function qlCreateTheaterTagEditor({value='',hidden=true,ariaLabel='画面提示词'}={}){
 const editor=document.createElement('div');editor.className='ql-chat-image-editor';editor.hidden=!!hidden;
 const textarea=document.createElement('textarea');textarea.className='ql-tc-tag-input ql-chat-image-tag-input';textarea.rows=3;textarea.value=String(value||'');textarea.setAttribute('aria-label',ariaLabel);
 const actions=document.createElement('div');actions.className='ql-chat-image-editor-actions';
 const saveTag=document.createElement('button');saveTag.type='button';saveTag.className='menu_button ql-chat-image-tag-save';saveTag.textContent='保存 Tag';
 const cancelTag=document.createElement('button');cancelTag.type='button';cancelTag.className='menu_button ql-chat-image-tag-cancel';cancelTag.textContent='取消';
 actions.append(saveTag,cancelTag);editor.append(textarea,actions);
 return {editor,textarea,saveTag,cancelTag};
}
function qlTcRenderResult(){
 const st=qlTcState;
 const host=st?._renderHost||document.querySelector('#ql-tc-result');if(!host)return;
 host.innerHTML='';if(!st)return;
 // 文字口令解析失败（比如被 responseLength 截断，image### 没收尾）：没有画面/聊天室可展示，
 // 但模型原始输出还在，不能就这么把 raw 吞掉让用户干等——摆出来方便判断是不是被截断了，
 // 并给个「重新生成文字」按钮，不用再手打一遍画面词/剧情词。
 if(st._parseFailed){
  const card=document.createElement('div');card.className='ql-theater-card ql-card';
  const note=document.createElement('p');note.className='ql-muted';note.textContent='模型没按口令格式写全（常见原因：输出太长被截断），下面是模型的原始输出，可以看看具体在哪断的：';
  const pre=document.createElement('textarea');pre.readOnly=true;pre.rows=10;pre.className='ql-chat-image-tag-input';pre.value=String(st.raw||'');
  card.append(note,pre);
  const row=document.createElement('div');row.className='ql-theater-result-actions';
  const retryText=document.createElement('button');retryText.type='button';retryText.className='menu_button ql-primary';retryText.textContent='重新生成文字';
  retryText.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();qlTcGenerate();});
  row.append(retryText);
  const discard=document.createElement('button');discard.type='button';discard.className='menu_button';discard.textContent='丢弃';
  discard.addEventListener('click',()=>{host.innerHTML='';qlTcState=null;const t=document.querySelector('#ql-tc-status');if(t)t.textContent='已丢弃。';});
  row.append(discard);card.append(row);host.append(card);return;
 }
 const candidates=Array.isArray(st._qlCandidates)?st._qlCandidates:[];
 const active=candidates[Number(st._qlIndex)]||null;
 if(active){st.url=active.url;st.generation=active.generation;st.prompt=active.prompt;st.renderedPrompt=active.renderedPrompt||active.prompt;}
 const styleKey=cfg().chatAlbumStyle||'follow';
 const card=document.createElement('div');card.className='ql-theater-card ql-card';
 if(st.title)card.append(qlMakeTitleBadge(st.title,styleKey));
 if(active){
  const figure=document.createElement('figure');figure.className='ql-chat-image ql-album-'+qlResolveAlbumStyle(styleKey);
  const img=document.createElement('img');img.src=active.url;img.loading='lazy';img.alt='小剧场候选图片';img.addEventListener('click',()=>openViewfinderImage(img.currentSrc||img.src));
  const prev=document.createElement('button');prev.type='button';prev.className='menu_button ql-chat-image-arrow ql-chat-image-arrow-prev';prev.setAttribute('aria-label','上一张');prev.title='上一张';prev.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
  const next=document.createElement('button');next.type='button';next.className='menu_button ql-chat-image-arrow ql-chat-image-arrow-next';next.setAttribute('aria-label','下一张');next.title='下一张';next.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>';
  const {controls,edit,reroll,remove}=qlCreateTheaterImageActionButtons({includeEdit:!st._editButtonHost,removeDisabled:candidates.length<=1,removeTitle:candidates.length<=1?'至少保留一张图片':'删除当前候选图'});
  const {editor,textarea,saveTag,cancelTag}=qlCreateTheaterTagEditor({value:active.prompt,hidden:!st._editButtonHost});
  const switchTo=index=>{if(index<0||index>=candidates.length)return;st._qlIndex=index;const chosen=candidates[index];st.url=chosen.url;st.generation=chosen.generation;st.prompt=chosen.prompt;st.renderedPrompt=chosen.renderedPrompt||chosen.prompt;qlTcRenderResult();};
  prev.disabled=Number(st._qlIndex)<=0;next.disabled=Number(st._qlIndex)>=candidates.length-1;remove.disabled=candidates.length<=1;
  prev.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();switchTo(Number(st._qlIndex)-1);});
  next.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();switchTo(Number(st._qlIndex)+1);});
  let touchX=0,touchY=0;img.addEventListener('touchstart',event=>{const t=event.changedTouches[0];touchX=t.clientX;touchY=t.clientY;},{passive:true});
  img.addEventListener('touchend',event=>{const t=event.changedTouches[0],dx=t.clientX-touchX,dy=t.clientY-touchY;if(Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy)*1.25)switchTo(Number(st._qlIndex)+(dx<0?1:-1));},{passive:true});
  edit.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();editor.hidden=!editor.hidden;if(!editor.hidden){textarea.value=String(st.prompt||'');textarea.focus();}});
  saveTag.addEventListener('click',()=>{const value=textarea.value.trim();if(!value){textarea.focus();return;}st.prompt=value;editor.hidden=true;const status=document.querySelector('#ql-tc-status');if(status)status.textContent=value===String(st.renderedPrompt||'').trim()?'Tag 已保存。':'Tag 已修改，点击重 Roll 才会生成新候选图。';});
  cancelTag.addEventListener('click',()=>{textarea.value=String(st.prompt||'');editor.hidden=true;});
  reroll.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();if(!editor.hidden)st.prompt=textarea.value.trim();qlTcReroll();});
  remove.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();if(candidates.length<=1)return;const removed=candidates[Number(st._qlIndex)];if(removed?._editRecord){const records=cfg().records||[];const recordIndex=records.indexOf(removed._editRecord);if(recordIndex>=0)records.splice(recordIndex,1);st._editRecords=(st._editRecords||[]).filter(record=>record!==removed._editRecord);save();history();}candidates.splice(Number(st._qlIndex),1);st._qlIndex=Math.min(Number(st._qlIndex),candidates.length-1);const chosen=candidates[st._qlIndex];st.url=chosen.url;st.generation=chosen.generation;st.prompt=chosen.prompt;st.renderedPrompt=chosen.renderedPrompt||chosen.prompt;qlTcRenderResult();const status=document.querySelector('#ql-tc-status');if(status)status.textContent='已删除当前候选图，其他图片已保留。';});
  figure.append(img,prev,next,controls);
  applyChatAlbumStyle(figure,styleKey);applyChatTheme(figure);card.append(figure);
  // Tag 编辑区作为图片卡片的下一个独立区块，直接向下展开，不再嵌套在图片 figure 内。
  card.append(editor);
 }
 if(!st._hideEggBlocks)(st.eggBlocks||[]).forEach(block=>{card.append(qlBuildEggChat(block.room,block.messages,undefined,false,styleKey));});
 const row=document.createElement('div');row.className='ql-theater-result-actions';
 // 文字部分已经写好（有画面提示词），但还没出图成功（第一次生成失败，或者还没试过）：
 // 给个重新出图按钮，直接拿已有的 prompt 重试，不用再花一次 LLM 调用重写文字。
 if(!active&&!Array.isArray(st._editRecords)&&String(st.prompt||'').trim()){
  // 还没出过图（V5整页漫画模式下故意不自动出图，等确认）或者上次出图失败：这里摆一个可编辑的
  // 画面提示词框，class 沿用 ql-tc-tag-input——qlTcReroll 本来就会自己从渲染区里找这个 class
  // 读取最新编辑值，不用额外接线。
  const previewWrap=document.createElement('div');previewWrap.className='ql-chat-image-editor';previewWrap.hidden=false;
  const previewTa=document.createElement('textarea');previewTa.className='ql-tc-tag-input ql-chat-image-tag-input';previewTa.rows=8;previewTa.value=String(st.prompt||'');previewTa.setAttribute('aria-label','画面提示词（出图前可编辑）');
  previewWrap.append(previewTa);card.append(previewWrap);
  const retryImage=document.createElement('button');retryImage.type='button';retryImage.className='menu_button ql-primary';retryImage.textContent=st.mangaV5?'生成图片':'重新出图';
  retryImage.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();st.prompt=previewTa.value.trim();qlTcReroll();});
  row.append(retryImage);
 }
 const saveButton=document.createElement('button');saveButton.type='button';saveButton.className='menu_button ql-primary';saveButton.textContent=st._editRecords?'保存修改':'收入小剧场';saveButton.dataset.tcSave='1';saveButton.disabled=!active||String(st.prompt||'').trim()!==String(st.renderedPrompt||'').trim();saveButton.addEventListener('click',qlTcSave);row.append(saveButton);
 const discard=document.createElement('button');discard.type='button';discard.className='menu_button';discard.textContent='丢弃';discard.addEventListener('click',()=>{if(st._renderHost)st._renderHost.innerHTML='';else qlTcRenderResult();qlTcState=null;const t=document.querySelector('#ql-tc-status');if(t)t.textContent='已丢弃。';});row.append(discard);
 card.append(row);
 // 编辑已收藏的小剧场时，直接把生成区的内容节点放进当前详情，不再额外套一张 ql-card。
 if(Array.isArray(st._editRecords)&&st._editRecords.length)host.append(...Array.from(card.childNodes));
 else host.append(card);
}
async function qlTcFetchWorldInfo(input,ctx){
 try{
  const mod=await import('/scripts/world-info.js');
  const check=mod?.checkWorldInfo;
  if(typeof check!=='function')return '';
  const chat=Array.isArray(ctx?.chat)?ctx.chat.slice(-12).filter(m=>m&&typeof m.mes==='string'&&m.mes.trim()).map(m=>String(m.mes)):[];
  const scanText=[...chat,String(input||'').trim()].filter(Boolean);
  const res=await check(scanText,1000000000,true);
  const activated=res?.allActivatedEntries;
  if(!activated)return '';
  const entries=activated instanceof Map?[...activated.values()]:[...activated];
  const sub=typeof ctx?.substituteParams==='function'?ctx.substituteParams:(x=>x);
  const seen=new Set(),chunks=[];
  for(const entry of entries){
   if(!entry)continue;
   let text='';
   try{text=String(sub(String(entry.content||''))||'').trim();}catch{text=String(entry.content||'').trim();}
   if(text&&!seen.has(text)){seen.add(text);chunks.push(text);}
  }
  return chunks.join('\n\n').trim();
 }catch(error){
  console.warn('[拾帧] 小剧场读取世界书失败（已忽略）',error);
  return '';
 }
}
function qlTcCharacterCardText(ctx){
 try{
  const id=ctx?.characterId;
  const cards=Array.isArray(ctx?.characters)&&ctx.characters.length?ctx.characters:(Array.isArray(window.characters)?window.characters:[]);
  const card=id!=null&&Number.isInteger(Number(id))&&Number(id)>=0?cards[Number(id)]:null;
  if(!card)return '';
  const fields=[
   ['角色名',card.name||card.avatar],
   ['角色描述',card.description],
   ['性格',card.personality],
   ['场景设定',card.scenario],
   ['开场白',card.first_mes],
   ['对话示例',card.mes_example],
   ['创作者备注',card.creator_notes],
   ['角色系统提示',card.system_prompt],
   ['角色后置指令',card.post_history_instructions]
  ];
  return fields.filter(([,value])=>String(value||'').trim()).map(([label,value])=>'【'+label+'】\n'+String(value).trim()).join('\n\n');
 }catch(error){console.warn('[拾帧] 小剧场读取角色卡失败（已忽略）',error);return '';}
}
async function qlTcRequestViaMainApi(messages,responseLength){
 const ctx=getContext();
 if(typeof ctx?.generateRaw!=='function')throw new Error('当前酒馆版本不支持 generateRaw（跟随主API生成小剧场需要它），请检查酒馆版本或改用「中文转Tag」同一套独立配置');
 const content=String(await ctx.generateRaw({prompt:messages,responseLength})||'').trim();
 if(!content)throw new Error('主API返回空内容');
 return content;
}
async function qlTcGenerateText(mode,input,ctx,styleValue){
 // 之前这里有两条路，但都会被”当前聊天记录/正文进度”带偏，这正是用户反馈的”小剧场根本不理
 // 我的输入，跑出来的全是正文剧情定格”的根因：①跟随主API用的是酒馆自己的 generateQuietPrompt，
 // 这个管线的设计就是”正常生成一次、只是不显示在聊天框里”，天然会把完整聊天记录一起喂给模型，
 // 不管 quietPrompt 里怎么强调”这不是续写正文”，模型还是会被最近几楼的剧情拉着走；②独立配置这条
 // 路之前手动塞了最近 12 条聊天记录当上下文，结尾还明说”请结合...聊天上下文...完成”，等于主动要求
 // 模型顺着正文续。小剧场的定位应该跟取景区”中文转Tag”一样——只认用户这次输入的内容，角色卡/
 // 世界书/预设只用来保持人设和世界观一致，不负责”接着刚才演到哪了”。所以现在两条路统一改成跟
 // 中文转Tag 同款做法：不传入任何聊天记录，只给模型「人设资料 + 这次的输入」，章节/剧情进度不再
 // 参与生成。
 const quietPrompt=qlTcBuildQuietPrompt(mode,input,styleValue),s=cfg();
 const panelCount=qlTcPanelCount(styleValue);
 const materials=[];
 try{const borrowed=qlPresetBorrowText();if(borrowed)materials.push('【当前预设资料——仅用于保持文风/格式规范一致，不代表要继续当前剧情进度】\n'+borrowed);}catch(error){console.warn('[拾帧] 小剧场读取预设参考失败（已忽略）',error);}
 try{const card=qlTcCharacterCardText(ctx);if(card)materials.push('【当前角色卡资料——仅用于保持人设/世界观一致，不代表要继续当前剧情进度】\n'+card);}catch(error){console.warn('[拾帧] 小剧场读取角色卡失败（已忽略）',error);}
 try{const roster=qlRosterText(ctx);if(roster&&!roster.startsWith('（角色词库里暂时'))materials.push('【拾帧角色名单资料】\n'+roster);}catch(error){console.warn('[拾帧] 小剧场读取角色名单失败（已忽略）',error);}
 try{const wi=await qlTcFetchWorldInfo(input,ctx);if(wi)materials.push('【当前激活的世界书内容——仅供参考人设/世界观设定，不代表要继续当前剧情进度】\n'+wi);}catch(error){console.warn('[拾帧] 小剧场读取世界书失败（已忽略）',error);}
 const system=[...materials,quietPrompt].filter(Boolean).join('\n\n');
 const messages=[{role:'user',content:"【视觉构图与分镜标注任务】\n你是一名专业的影视美术指导与视觉分镜师，负责将文学剧本片段客观转译为标准的画面构图、光影、表情、动作与场景标签。请严格按照下方的格式规范与角色设定直接输出最终结果，不需要任何开场白、解释或多余对话。\n\n"+system+"\n\n【本次待转译输入】\n"+String(input||'').trim()}];
 return s.llmTagMode==='custom'
  ?await qlRequestLlmTagViaCustomApi(messages)
  :await qlTcRequestViaMainApi(messages,panelCount>1?4096:2560);
}
async function qlTcGenerate(){
 if(qlTcBusy)return;
 const statusEl=document.querySelector('#ql-tc-status'),btn=document.querySelector('#ql-tc-generate');
 const input=String(document.querySelector('#ql-tc-input')?.value||'').trim();
 const mode=document.querySelector('#ql-tc-mode')?.value==='plot'?'plot':'scene';
 const styleValue=String(document.querySelector('#ql-tc-style')?.value||'egg');
 const styleMode=/^comic/.test(styleValue)?'comic':'egg';
 const mangaV5=styleValue==='comicV5';
 if(!input){if(statusEl)statusEl.textContent='先写点画面词或剧情词。';return;}
 if(cfg().enabled===false){if(statusEl)statusEl.textContent='拾帧已停用；请先在偏好设置中重新启用插件。';return;}
 const ctx=getContext();
 if(cfg().llmTagMode!=='custom'&&typeof ctx?.generateQuietPrompt!=='function'){if(statusEl)statusEl.textContent='当前酒馆版本不支持静默生成（generateQuietPrompt），请检查酒馆主 API。';return;}
 qlTcBusy=true;if(btn)btn.disabled=true;
 try{
  const llmMode=cfg().llmTagMode==='custom'?'拾帧独立 LLM':'酒馆主 API';
  if(statusEl)statusEl.textContent='正在让模型写小剧场…（'+llmMode+'；会带上预设、聊天上下文、角色卡和世界书）';
  const raw=await qlTcGenerateText(mode,input,ctx,styleValue);
  if(!raw)throw new Error('模型返回空内容');
  const parsed=qlTcParse(raw,qlTcPanelCount(styleValue));
  if(!parsed.prompt||!parsed.eggBlocks.length){
   // 不再直接吞掉 raw：解析失败多半是输出被截断，把原始文字摆出来方便判断，
   // 并留一个「重新生成文字」按钮，不用用户重新手打一遍画面词/剧情词。
   qlTcState={title:parsed.title||'',eggBlocks:[],prompt:'',raw,url:'',generation:null,renderedPrompt:'',styleMode,mangaV5,_qlCandidates:[],_qlIndex:-1,_parseFailed:true};
   throw new Error(!parsed.prompt?'模型输出里没有找到 image###…### 画面提示词':'模型输出里没有找到 eggroom### 聊天室口令（没有聊天室就不会显示在小剧场里）');
  }
  let prompt=parsed.prompt;
  // 条漫模式不打 [彩蛋] 标记：qlSplitKind 认出这个前缀就会强制 Q 版/不注入体型通用词，
  // 条漫要的是正常比例，所以这里不能像彩蛋那样无条件补前缀。
  if(styleMode!=='comic'&&!/^\s*[\[【]\s*彩蛋/.test(prompt))prompt='[彩蛋]'+prompt;
  // V5 整页漫画的提示词是 <image>@page/@panel/@character…</image> 这种多行结构化文本，不是
  // 给人读的"扁平逗号 tag"，缺词条检测(qlGuardMissingNames)是按后者的格式扫描的，拿这种结构
  // 化文本去跑只会抓出一堆英文句子里的误报，所以这里直接跳过，不弹窗。
  const looksMangaV5=mangaV5&&qlLooksLikeMangaV5Prompt(prompt);
  if(!looksMangaV5&&!await qlGuardMissingNames(prompt,ctx)){if(statusEl)statusEl.textContent='已取消。';return;}
  qlTcState={title:parsed.title,eggBlocks:parsed.eggBlocks,panelTexts:parsed.panelTexts||[],prompt,raw,url:'',generation:null,renderedPrompt:'',styleMode,mangaV5,_qlCandidates:[],_qlIndex:-1};
  if(mangaV5){
   // V5 整页漫画模式不自动出图：这段文字是插件自己起的 LLM 调用写的，经常不听话（比如把
   // 词库里"乔:1.2"自己音译成"Qiao:1.2"，或者给没登记过外貌的角色也编了名字直接往下写），
   // 先摆出来让检查一遍、需要的话手动改一改，确认没问题再点「生成图片」，不白费一次真实生图。
   qlTcRenderResult();
   if(statusEl)statusEl.textContent='文字已写好——V5整页漫画模式不会自动出图，检查一下下面的画面提示词（尤其是人名有没有写对、有没有编了没登记过的角色），确认或改好后点「生成图片」。';
   return;
  }
  if(statusEl)statusEl.textContent='文字已写好，正在出图…'+(parsed.extraImages?'（模型多写了 '+parsed.extraImages+' 张图的口令，只画第一张）':'');
  await qlTcMakeImage(qlTcState);
  qlTcRenderResult();
  if(statusEl)statusEl.textContent='完成。满意的话点「收入小剧场」。';
 }catch(error){
  console.error('[拾帧 Lite] 小剧场创作失败',error);
  if(statusEl)statusEl.textContent='生成失败：'+(error?.message||String(error));
  // 以前这里只要 qlTcState 有文字没图片就直接清空——文字（标题/聊天室/画面提示词）等于白写，
  // 用户还得重新花一次 LLM 调用。现在改成保留状态并重新渲染，渲染里会给「重新出图」按钮，
  // 网络问题导致出图失败时可以直接重试，不丢文字。
  if(qlTcState)qlTcRenderResult();
 }finally{
  qlTcBusy=false;if(btn)btn.disabled=false;
 }
}
async function qlTcReroll(){
 const st=qlTcState;if(!st||qlTcBusy)return;
 const statusEl=st._inlineStatusEl||document.querySelector('#ql-tc-status');
 const editedPrompt=(st._renderHost||document.querySelector('#ql-tc-result'))?.querySelector('.ql-tc-tag-input');if(editedPrompt)st.prompt=editedPrompt.value.trim();
 if(!st.prompt){if(statusEl){statusEl.hidden=false;statusEl.textContent='画面 Tag 不能为空。';}return;}
 qlTcBusy=true;
 try{
  if(statusEl){statusEl.hidden=false;statusEl.classList.add('is-loading');statusEl.textContent=st._inlineTheater?'正在重 Roll 中…':'正在生成新的候选图…';}
  const editTarget=Array.isArray(st._editRecords)?st._editRecords[Number(st._qlIndex)]||null:null;
  await qlTcMakeImage(st);
  if(editTarget&&st._qlCandidates?.length)st._qlCandidates[st._qlIndex]._editRecord=editTarget;
  if(st._inlineTheater){
   qlTcSave();
   return;
  }
  qlTcRenderResult();
  if(statusEl)statusEl.textContent='已新增候选图；之前的图片仍然保留。';
 }catch(error){
  console.error('[拾帧 Lite] 小剧场重 Roll 失败',error);
  if(statusEl){statusEl.hidden=false;statusEl.classList.remove('is-loading');statusEl.textContent='重 Roll 失败：'+(error?.message||String(error));}
 }finally{
  qlTcBusy=false;
  if(st._inlineRerollButton&&!st._inlineRerollButton.isConnected)st._inlineRerollButton=null;
  if(st._inlineRerollButton)st._inlineRerollButton.disabled=false;
  if(st._inlineStatusEl)st._inlineStatusEl.classList.remove('is-loading');
 }
}
function qlTcSave(){
 const st=qlTcState;if(!st||!Array.isArray(st._qlCandidates)||!st._qlCandidates.length)return;
 const editedPrompt=(st._renderHost||document).querySelector('.ql-tc-tag-input');if(editedPrompt)st.prompt=editedPrompt.value.trim();
 if(!st.prompt||String(st.prompt).trim()!==String(st.renderedPrompt||'').trim()){const statusEl=document.querySelector('#ql-tc-status');if(statusEl)statusEl.textContent='画面 Tag 已修改，请先点「重 Roll 图片」应用后再保存。';return;}
 const ctx=getContext()||{},cur=currentCharacter();
 if(st._appendToGroup){
  // 已收藏小剧场详情页里的「重 Roll」：新开一张记录加进同一个分组，不覆盖旧的，
  // 这样左右箭头才有东西可切；尺寸也不强制沿用旧图，交给下面 storeChatRecord 走
  // 正常的"跟随当前取景区全局宽高"路径。
  const info=st._appendToGroup;
  const candidate=st._qlCandidates[Number(st._qlIndex)]||st._qlCandidates[st._qlCandidates.length-1];if(!candidate?.url)return;
  const groupId=info.groupId||('theater:'+Date.now().toString(36)+':'+Math.random().toString(36).slice(2,6));
  if(!info.groupId&&info.legacyRecord)info.legacyRecord.theaterGroupId=groupId;
  let newPrompt=String(candidate.prompt||'');
  if(st.styleMode!=='comic'&&!/^\s*[\[【]\s*彩蛋/.test(newPrompt))newPrompt='[彩蛋]'+newPrompt;
  const candidateKey='theater-add:'+Date.now().toString(36)+':'+Math.random().toString(36).slice(2,6);
  const meta={source:'theater',mesStamp:'',characterName:info.albumCharacterName||'',characterKey:info.albumCharacterKey??''};
  const rec=storeChatRecord(candidate.url,newPrompt,candidateKey,meta,candidate.generation);
  rec.albumCharacterName=info.albumCharacterName;rec.albumCharacterKey=info.albumCharacterKey;rec.collection='character-album';
  rec.eggTitle=info.eggTitle;rec.eggBlocks=info.eggBlocks;rec.eggAlbumStyle=info.eggAlbumStyle;
  rec.theaterGroupId=groupId;rec.theaterStyleMode=st.styleMode==='comic'?'comic':'egg';rec.theaterMangaV5=!!st.mangaV5;rec.panelTexts=info.panelTexts||[];
  save();history();renderTheater();
  if(st._renderHost)st._renderHost.innerHTML='';qlTcState=null;
  const statusEl=document.querySelector('#ql-tc-status');if(statusEl)statusEl.textContent='已新增一张图片到同一个小剧场分组，左右切换可以回看之前的。';
  return;
 }
 if(Array.isArray(st._editRecords)&&st._editRecords.length){
  const candidate=st._qlCandidates[Number(st._qlIndex)]||st._qlCandidates[st._qlCandidates.length-1];const record=candidate?._editRecord||st._editRecords[Number(st._qlIndex)]||st._editRecords[0];if(!record||!candidate?.url)return;
  const generation=candidate.generation||resolveChatImageGeneration(candidate.prompt,ctx,st.styleMode==='comic'?'':'egg');
  const presetIndex=Number(generation.presetIndex??-1),preset=generation.preset||(presetIndex>=0?cfg().presets?.[presetIndex]:null),vibe=generation.vibe;
  record.basePrompt=candidate.prompt;record.prompt=generation.prompt;record.negative=qlWithExtraNeg(generation.negative||cfg().negative||'',cfg());
  record.provider=cfg().provider;record.model=cfg().provider!=='openai'?cfg().naiModel:cfg().model;
  record.size=cfg().provider!=='openai'?(generation.sizeOverride||st.sizeOverride||cfg().naiWidth+'x'+cfg().naiHeight):cfg().size;record.quality=cfg().provider==='openai'?cfg().quality:null;
  record.naiPromptData=generation.naiPromptData&&Array.isArray(generation.naiPromptData.characters)&&generation.naiPromptData.characters.length?{basePrompt:String(generation.naiPromptData.basePrompt||''),characters:generation.naiPromptData.characters.map(x=>({key:x.key,prompt:x.prompt}))}:null;
  record.preset=preset?{name:preset.name||'',index:presetIndex,source:preset.source||'local'}:null;
  record.vibe=vibe?{name:vibe.name||'',entries:(vibe.entries||[]).map(entry=>({name:entry.name||'',strength:entry.strength??0.6}))}:null;
  record.updatedAt=Date.now();record.dataUrl=candidate.url;record.theaterStyleMode=st.styleMode==='comic'?'comic':'egg';record.panelTexts=Array.isArray(st.panelTexts)?st.panelTexts:(record.panelTexts||[]);
  save();history();renderTheater();
  if(typeof candidate.url==='string'&&/^data:image\//i.test(candidate.url))persistImageToTavern(candidate.url,record.taskKey||('theater-edit-'+Date.now())).then(path=>{if(record.dataUrl===candidate.url){record.dataUrl=path;save();history();renderTheater();}}).catch(error=>console.warn('[拾帧] 小剧场重绘图转存失败，原图仍保留。',error));
  if(st._renderHost)st._renderHost.innerHTML='';qlTcState=null;const statusEl=document.querySelector('#ql-tc-status');if(statusEl)statusEl.textContent='已保存修改；原小剧场分组、聊天室和角色相册归属均已保留。';return;
 }
 const name=String(cur.name||ctx.name2||'当前角色').trim()||'当前角色';
 const taskKey='theater:'+Date.now().toString(36)+':'+Math.random().toString(36).slice(2,6);
 const meta={source:'theater',mesStamp:'',characterName:name,characterKey:cur.id||''};
 const styleMode=st.styleMode==='comic'?'comic':'egg';
 for(let i=0;i<st._qlCandidates.length;i++){
  const candidate=st._qlCandidates[i];if(!candidate?.url||!candidate?.generation)continue;
  if(styleMode!=='comic'&&!/^\s*[\[【]\s*彩蛋/.test(String(candidate.prompt||'')))candidate.prompt='[彩蛋]'+String(candidate.prompt||'');
  const candidateKey=taskKey+':'+String(i+1);
  const rec=storeChatRecord(candidate.url,candidate.prompt,candidateKey,meta,candidate.generation);
  rec.albumCharacterName=name;rec.albumCharacterKey=cur.id||'';rec.collection='character-album';
  rec.eggTitle=st.title||null;rec.eggBlocks=st.eggBlocks;rec.eggAlbumStyle=cfg().chatAlbumStyle||'follow';rec.theaterGroupId=taskKey;rec.theaterStyleMode=styleMode;rec.theaterMangaV5=!!st.mangaV5;rec.panelTexts=Array.isArray(st.panelTexts)?st.panelTexts:[];
 }
 save();history();
 const savedCount=st._qlCandidates.length;
 qlTcState=null;qlTcRenderResult();
 const statusEl=document.querySelector('#ql-tc-status');
 if(statusEl)statusEl.textContent='已收入小剧场：'+savedCount+' 张图片均已保存到「'+name+'」角色相册。';
 renderTheater();
}
// ===== 条漫气泡（叠在已收藏条漫图片上的可拖拽台词气泡；跟聊天室各自独立，互不影响）=====
// 气泡数据存在 record.bubbles=[{id,shape,x,y,w,h,text}]，x/y/w/h 都是百分比(0-100)，不管显示
// 多大、导出多大分辨率都不用换算。只在条漫(theaterStyleMode==='comic')图片上挂这一层。
function qlBubbleId(){return 'b'+Math.random().toString(36).slice(2,9);}
function qlBubbleClearLayer(figure){figure.querySelectorAll('.ql-bubble-layer,.ql-bubble-toolbar').forEach(n=>n.remove());}
function qlAttachBubbleLayer(figure,img,record){
 if(!figure||!img||!record)return;
 qlBubbleClearLayer(figure);
 if(!Array.isArray(record.bubbles))record.bubbles=[];
 // 自动预填：只在这张图从没手动加过气泡、且模型给了分镜台词时做一次；之后哪怕用户删光了也不会再自动补。
 if(!record.bubbles.length&&!record._bubblesAutoFilled&&Array.isArray(record.panelTexts)&&record.panelTexts.some(t=>String(t||'').trim())){
  const texts=record.panelTexts.map(t=>String(t||'').trim()).filter(Boolean);
  texts.forEach((t,i)=>record.bubbles.push({id:qlBubbleId(),shape:'speech',x:8+((i%2)*46),y:6+Math.floor(i/2)*30+(i%2)*10,w:40,h:22,text:t}));
 }
 record._bubblesAutoFilled=true;
 const layer=document.createElement('div');layer.className='ql-bubble-layer';figure.append(layer);
 const persist=()=>{try{save();}catch(error){console.warn('[拾帧] 气泡保存失败',error);}};
 const renderOne=bubble=>{
  const el=document.createElement('div');el.className='ql-bubble ql-bubble-'+(bubble.shape==='thought'?'thought':'speech');
  el.style.left=bubble.x+'%';el.style.top=bubble.y+'%';el.style.width=bubble.w+'%';el.style.height=bubble.h+'%';
  const shape=document.createElement('div');shape.className='ql-bubble-shape';
  const ta=document.createElement('textarea');ta.className='ql-bubble-text';ta.value=bubble.text||'';ta.placeholder='台词…';
  const del=document.createElement('button');del.type='button';del.className='ql-bubble-del';del.setAttribute('aria-label','删除气泡');del.textContent='×';
  const handle=document.createElement('div');handle.className='ql-bubble-handle';
  el.append(shape,ta,del,handle);
  ta.addEventListener('pointerdown',e=>e.stopPropagation());
  ta.addEventListener('input',()=>{bubble.text=ta.value;persist();});
  del.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const idx=record.bubbles.indexOf(bubble);if(idx>=0)record.bubbles.splice(idx,1);el.remove();persist();});
  handle.title='拖动可自由调整宽高（可不等比）';
  let dragging=null,pinch=null;
  // 双指在气泡上捏合/撑开 = 整体等比例缩放（手机上最自然的手势），跟右下角圆点的
  // 自由拉伸互不冲突：触点数达到 2 个就切到缩放模式，降回 1 个或 0 个再恢复拖动/结束。
  const touchPoints=new Map();
  shape.addEventListener('pointerdown',e=>{
   e.preventDefault();shape.setPointerCapture(e.pointerId);
   touchPoints.set(e.pointerId,{x:e.clientX,y:e.clientY});
   const rect=layer.getBoundingClientRect();
   if(touchPoints.size>=2){
    dragging=null;
    const pts=[...touchPoints.values()];
    pinch={dist:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),startW:bubble.w,startH:bubble.h,centerX:bubble.x+bubble.w/2,centerY:bubble.y+bubble.h/2,rect};
   }else{
    pinch=null;
    dragging={startX:e.clientX,startY:e.clientY,startLeft:bubble.x,startTop:bubble.y,rect};
   }
  });
  shape.addEventListener('pointermove',e=>{
   if(touchPoints.has(e.pointerId))touchPoints.set(e.pointerId,{x:e.clientX,y:e.clientY});
   if(pinch&&touchPoints.size>=2){
    const pts=[...touchPoints.values()];
    const dist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
    const ratio=pinch.dist>0?dist/pinch.dist:1;
    let newW=Math.max(10,Math.min(100,pinch.startW*ratio)),newH=Math.max(8,Math.min(100,pinch.startH*ratio));
    let newX=pinch.centerX-newW/2,newY=pinch.centerY-newH/2;
    newX=Math.max(0,Math.min(100-newW,newX));newY=Math.max(0,Math.min(100-newH,newY));
    bubble.w=newW;bubble.h=newH;bubble.x=newX;bubble.y=newY;
    el.style.left=bubble.x+'%';el.style.top=bubble.y+'%';el.style.width=bubble.w+'%';el.style.height=bubble.h+'%';
    return;
   }
   if(!dragging)return;
   const dxPct=(e.clientX-dragging.startX)/dragging.rect.width*100,dyPct=(e.clientY-dragging.startY)/dragging.rect.height*100;
   bubble.x=Math.max(0,Math.min(100-bubble.w,dragging.startLeft+dxPct));bubble.y=Math.max(0,Math.min(100-bubble.h,dragging.startTop+dyPct));
   el.style.left=bubble.x+'%';el.style.top=bubble.y+'%';
  });
  const endDrag=e=>{
   if(e&&touchPoints.has(e.pointerId))touchPoints.delete(e.pointerId);
   if(touchPoints.size<2)pinch=null;
   if(touchPoints.size===0){dragging=null;persist();}
  };
  shape.addEventListener('pointerup',endDrag);shape.addEventListener('pointercancel',endDrag);
  let resizing=null;
  handle.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();resizing={startX:e.clientX,startY:e.clientY,startW:bubble.w,startH:bubble.h,rect:layer.getBoundingClientRect()};handle.setPointerCapture(e.pointerId);});
  handle.addEventListener('pointermove',e=>{
   if(!resizing)return;
   const dwPct=(e.clientX-resizing.startX)/resizing.rect.width*100,dhPct=(e.clientY-resizing.startY)/resizing.rect.height*100;
   bubble.w=Math.max(10,Math.min(100-bubble.x,resizing.startW+dwPct));bubble.h=Math.max(8,Math.min(100-bubble.y,resizing.startH+dhPct));
   el.style.width=bubble.w+'%';el.style.height=bubble.h+'%';
  });
  const endResize=()=>{if(resizing){resizing=null;persist();}};
  handle.addEventListener('pointerup',endResize);handle.addEventListener('pointercancel',endResize);
  return el;
 };
 const redraw=()=>{layer.querySelectorAll('.ql-bubble').forEach(n=>n.remove());record.bubbles.forEach(b=>layer.append(renderOne(b)));};
 redraw();
 const toolbar=document.createElement('div');toolbar.className='ql-bubble-toolbar';
 const addSpeech=document.createElement('button');addSpeech.type='button';addSpeech.className='menu_button';addSpeech.textContent='+ 对话气泡';
 const addThought=document.createElement('button');addThought.type='button';addThought.className='menu_button';addThought.textContent='+ 心理气泡';
 const exportBtn=document.createElement('button');exportBtn.type='button';exportBtn.className='menu_button ql-primary';exportBtn.textContent='合成导出';
 addSpeech.addEventListener('click',()=>{record.bubbles.push({id:qlBubbleId(),shape:'speech',x:20,y:20,w:40,h:20,text:''});persist();redraw();});
 addThought.addEventListener('click',()=>{record.bubbles.push({id:qlBubbleId(),shape:'thought',x:20,y:20,w:40,h:20,text:''});persist();redraw();});
 exportBtn.addEventListener('click',()=>qlBubbleExport(img,record));
 toolbar.append(addSpeech,addThought,exportBtn);
 const hint=document.createElement('p');hint.className='ql-muted ql-bubble-hint';
 hint.textContent='气泡：单指拖动移动位置；拖右下角圆点可自由调整宽高；双指在气泡上捏合/撑开可整体等比例缩放；点图片（不是气泡本身）可以直接看拼好台词后的预览效果。';
 figure.after(hint,toolbar);
}
function qlWrapCanvasText(ctx,text,maxWidth){
 const out=[];
 for(const para of String(text||'').split(/\n+/)){
  let line='';
  for(const ch of para){const test=line+ch;if(ctx.measureText(test).width>maxWidth&&line){out.push(line);line=ch;}else line=test;}
  if(line)out.push(line);
 }
 return out;
}
function qlBubbleDrawOnCanvas(ctx,bubble,imgW,imgH){
 const x=bubble.x/100*imgW,y=bubble.y/100*imgH,w=bubble.w/100*imgW,h=bubble.h/100*imgH;
 const r=Math.min(w,h)*(bubble.shape==='thought'?0.5:0.22);
 ctx.save();
 // 导出合成时气泡底不做纯白不透明——纯白平涂贴上去的感觉很"浮空"，V5直出那种是画进原图里的，
 // 降一点不透明度、加一圈淡淡的投影，让它更像"嵌"在画面里而不是贴在最上面的一张纸。
 ctx.shadowColor='rgba(0,0,0,.22)';ctx.shadowBlur=Math.max(3,Math.min(w,h)*0.035);ctx.shadowOffsetY=Math.max(1,Math.min(w,h)*0.012);
 ctx.fillStyle='rgba(255,255,255,.88)';ctx.strokeStyle='rgba(26,26,26,.9)';ctx.lineWidth=Math.max(2,Math.min(w,h)*0.02);
 ctx.beginPath();
 if(typeof ctx.roundRect==='function')ctx.roundRect(x,y,w,h,r);
 else{ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);}
 ctx.closePath();ctx.fill();ctx.shadowColor='transparent';ctx.stroke();
 if(bubble.shape==='thought'){
  let cx=x+w*0.22,cy=y+h,rr=Math.min(w,h)*0.09;
  for(let i=0;i<3;i++){cx-=rr*1.6;cy+=rr*1.4;rr*=0.7;ctx.beginPath();ctx.arc(cx,cy,Math.max(1.5,rr),0,Math.PI*2);ctx.fill();ctx.stroke();}
 }else{
  const tailX=x+w*0.28,tailBaseW=Math.min(w,h)*0.18;
  ctx.beginPath();ctx.moveTo(tailX,y+h-2);ctx.lineTo(tailX-tailBaseW*0.4,y+h+tailBaseW);ctx.lineTo(tailX+tailBaseW*0.6,y+h-2);ctx.closePath();ctx.fill();ctx.stroke();
 }
 const text=String(bubble.text||'').trim();
 if(text){
  const padY=h*0.16,boxW=w-w*0.12*2;
  let fontSize=Math.max(12,Math.min(h*0.22,w*0.12)),lines=[];
  ctx.fillStyle='#1a1a1a';ctx.textBaseline='middle';ctx.textAlign='center';
  for(let attempt=0;attempt<3;attempt++){
   ctx.font=fontSize+'px sans-serif';
   lines=qlWrapCanvasText(ctx,text,boxW);
   if(lines.length*fontSize*1.25<=h-padY*2||fontSize<=11)break;
   fontSize*=0.8;
  }
  ctx.font=fontSize+'px sans-serif';
  const lineH=fontSize*1.25,totalH=lines.length*lineH,startY=y+h/2-totalH/2+lineH/2;
  lines.forEach((line,i)=>ctx.fillText(line,x+w/2,startY+i*lineH));
 }
 ctx.restore();
}
// 合成/预览共用同一份"画布拼好"逻辑，导出按钮和"点空白处看预览"都调这个，不用各写一套。
async function qlBubbleComposite(img,record){
 const src=img.currentSrc||img.src;
 let bitmap=null;
 if(typeof createImageBitmap==='function'){try{const res=await fetch(src);bitmap=await createImageBitmap(await res.blob());}catch{bitmap=null;}}
 const width=bitmap?bitmap.width:img.naturalWidth,height=bitmap?bitmap.height:img.naturalHeight;
 if(!width||!height)throw new Error('无法读取图片尺寸');
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const ctx=canvas.getContext('2d');
 if(bitmap)ctx.drawImage(bitmap,0,0,width,height);else ctx.drawImage(img,0,0,width,height);
 (record.bubbles||[]).forEach(b=>qlBubbleDrawOnCanvas(ctx,b,width,height));
 return canvas;
}
async function qlBubbleExport(img,record){
 try{
  const canvas=await qlBubbleComposite(img,record);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw new Error('合成失败');
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='shizhen-comic-'+Date.now()+'.png';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
 }catch(error){console.error('[拾帧] 气泡合成导出失败',error);alert('合成导出失败：'+(error?.message||String(error)));}
}
// 不下载文件，只是把拼好的效果用放大图弹窗显示一下，方便随时看效果，不用每次都真的导出一遍。
async function qlBubblePreview(img,record){
 try{
  const canvas=await qlBubbleComposite(img,record);
  openViewfinderImage(canvas.toDataURL('image/png'));
 }catch(error){console.error('[拾帧] 气泡预览失败',error);alert('预览失败：'+(error?.message||String(error)));}
}
function qlTcBind(){
 const box=document.querySelector('#ql-theater-compose');if(!box)return;
 qlTcRefreshCombos();
 if(box.dataset.qlBound==='1')return;
 box.dataset.qlBound='1';
 const s=cfg(),modeEl=document.querySelector('#ql-tc-mode'),inputEl=document.querySelector('#ql-tc-input'),sizeEl=document.querySelector('#ql-tc-size'),comboEl=document.querySelector('#ql-tc-combo'),styleEl=document.querySelector('#ql-tc-style');
 if(modeEl){modeEl.value=s.theaterComposeMode==='plot'?'plot':'scene';modeEl.addEventListener('change',()=>{cfg().theaterComposeMode=modeEl.value;save();});}
 const mangaStyleEl=document.querySelector('#ql-tc-manga-style'),mangaRow=document.querySelector('#ql-tc-manga-style-row');
 if(mangaStyleEl&&!mangaStyleEl.dataset.qlFilled){mangaStyleEl.dataset.qlFilled='1';QL_TC_MANGA_STYLES.forEach(x=>{const opt=document.createElement('option');opt.value=x.id;opt.textContent=x.label;mangaStyleEl.append(opt);});}
 const qlSyncTcStyleRow=()=>{if(mangaRow)mangaRow.hidden=styleEl?.value!=='comicV5';};
 if(mangaStyleEl){mangaStyleEl.value=[...mangaStyleEl.options].some(o=>o.value===s.theaterMangaStyle)?s.theaterMangaStyle:'eromanga';mangaStyleEl.addEventListener('change',()=>{cfg().theaterMangaStyle=mangaStyleEl.value;save();});}
 if(styleEl){
  styleEl.value=[...styleEl.options].some(o=>o.value===s.theaterComposeStyle)?s.theaterComposeStyle:'egg';
  // V5 整页漫画选项只有当前选的 NAI 模型是 V5 的时候才能选——发给非 V5 模型完全没用。
  // 跟 Variety+ 那个开关一样的思路：切模型的时候顺带把这个选项的可用性也同步一下。
  const v5Opt=document.querySelector('#ql-tc-style-v5-opt');
  const qlSyncTcStyleV5=()=>{
   const naiModel=String(document.querySelector('#ql-fast-nai-model')?.value||cfg().naiModel||'');
   const isV5=/^nai-diffusion-5-/i.test(naiModel);
   if(v5Opt)v5Opt.disabled=!isV5;
   if(!isV5&&styleEl.value==='comicV5'){styleEl.value='egg';cfg().theaterComposeStyle='egg';save();}
   qlSyncTcStyleRow();
  };
  qlSyncTcStyleV5();
  document.querySelector('#ql-fast-nai-model')?.addEventListener('change',qlSyncTcStyleV5);
  styleEl.addEventListener('change',()=>{cfg().theaterComposeStyle=styleEl.value;save();qlSyncTcStyleRow();});
 }
 if(inputEl){inputEl.value=String(s.theaterComposeText||'');inputEl.addEventListener('change',()=>{cfg().theaterComposeText=inputEl.value;save();});}
 if(sizeEl){sizeEl.value=[...sizeEl.options].some(o=>o.value===s.theaterComposeSize)?s.theaterComposeSize:'';sizeEl.addEventListener('change',()=>{cfg().theaterComposeSize=sizeEl.value;save();});}
 if(comboEl)comboEl.addEventListener('change',()=>{cfg().theaterComposeCombo=comboEl.value;save();});
 document.querySelector('#ql-tc-generate')?.addEventListener('click',qlTcGenerate);
}
// 小剧场：收藏图片时顺手存下来的标题/彩蛋聊天室快照列表。直接复用 qlMakeTitleBadge/qlBuildEggChat
// 这两个正文里已经在用、经过验证的组件来画，不用另起一套渲染逻辑，重 Roll 过后也能在这原样回看。
// 预设「组合编辑器」的试画：不用弹窗（折腾过两轮层级问题，而且关掉旧弹窗再开新弹窗看起来
// 像"自动消失"），改成和角色词条库"原地试画"一样的做法——点一下在这一行下面直接展开一块区域，
// 核心生成逻辑（qlResolveWithNames + resolveCombinationGeneration + requestImage）完全不变。
function qlToggleComboTryBox(index,box){
 if(!box)return;
 const willOpen=box.hidden;
 document.querySelectorAll('.ql-combo-try-box').forEach(b=>{if(b!==box)b.hidden=true;});
 box.hidden=!willOpen;
 if(!willOpen)return;
 if(box.dataset.bound==='1'){box.scrollIntoView({behavior:'smooth',block:'nearest'});return;}
 box.dataset.bound='1';
 const initial=cfg();
 const pos=box.querySelector('.ql-combo-try-pos'),neg=box.querySelector('.ql-combo-try-neg'),sizeSel=box.querySelector('.ql-combo-try-size'),draw=box.querySelector('.ql-combo-try-draw'),msg=box.querySelector('.ql-combo-try-status'),img=box.querySelector('.ql-combo-try-img'),actions=box.querySelector('.ql-combo-try-actions'),saveBtn=box.querySelector('.ql-combo-try-save'),avatarBtn=box.querySelector('.ql-combo-try-avatar');
 const sizes=initial.provider==='openai'?[['1024x1024','正方形 · 1024 × 1024'],['1024x1536','竖版 · 1024 × 1536'],['1536x1024','横版 · 1536 × 1024']]:[['832x1216','竖版 · 832 × 1216'],['768x1344','长竖版 · 768 × 1344'],['1024x1024','正方形 · 1024 × 1024'],['1216x832','横版 · 1216 × 832'],['1344x768','宽横版 · 1344 × 768']];sizes.forEach(([v,t])=>sizeSel.add(new Option(t,v)));
 let lastTry=null;
 draw.onclick=async()=>{
  if(draw.disabled)return;draw.disabled=true;draw.textContent='生成中…';msg.textContent='正在使用预设绑定的画师串与 Vibe 生成…';actions.hidden=true;
  try{
   const current=cfg(),target=current.combinations?.[index];if(!target)throw new Error('这条预设已不存在，请刷新列表后重试。');
   const preset=current.presets?.[Number(target.artistIndex??-1)]||null;
   const resolved=qlResolveWithNames(pos.value.trim(),getContext(),p=>resolveCombinationGeneration(p,index,current));
   resolved.negative=[resolved.negative,neg.value.trim()].filter(Boolean).join(', ');
   const useSize=sizeSel.value||(current.provider!=='openai'?(current.naiWidth+'x'+current.naiHeight):current.size);
   const url=await requestImage(resolved.prompt,resolved.negative,resolved.vibe,resolved.naiPromptData||null,null,sizeSel.value);
   img.src=url;img.hidden=false;actions.hidden=false;saveBtn.disabled=false;saveBtn.textContent='存到底片';
   lastTry={url,comboIndex:index,prompt:resolved.prompt,basePrompt:pos.value.trim(),negative:resolved.negative,preset,vibe:resolved.vibe,size:useSize,saved:false};
   msg.textContent='试画完成（还没存）。满意的话可以存到底片，或设为这条预设的头像；不满意改改提示词再点一次。';
  }catch(e){msg.textContent='试画失败：'+(e?.message||e);}
  finally{draw.disabled=false;draw.textContent='试画一张';}
 };
 saveBtn.onclick=async()=>{
  const t=lastTry;if(!t)return;if(t.saved){msg.textContent='这张已经存过了。';return;}
  saveBtn.disabled=true;saveBtn.textContent='保存中…';
  try{
   const c=cfg(),stored=await persistImageToTavern(t.url,'combo-try-'+Date.now());
   c.records.unshift({at:Date.now(),source:'preset-try',collection:'cache',prompt:t.prompt,basePrompt:t.basePrompt||'',negative:qlWithExtraNeg(t.negative||'',c),provider:c.provider,model:c.provider!=='openai'?c.naiModel:c.model,size:t.size||(c.provider!=='openai'?(c.naiWidth+'x'+c.naiHeight):c.size),dataUrl:stored,preset:t.preset?{name:t.preset.name||''}:null,vibe:t.vibe?{name:t.vibe.name||'',entries:(t.vibe.entries||[]).map(entry=>({name:entry.name||'',strength:entry.strength??0.6}))}:null});
   save();t.saved=true;saveBtn.textContent='已存到底片';msg.textContent='已存到底片，可以在底片列表里查看。';try{history();}catch{}
  }catch(error){saveBtn.disabled=false;saveBtn.textContent='存到底片';msg.textContent='保存失败：'+(error?.message||error);}
 };
 avatarBtn.onclick=async()=>{
  const t=lastTry;if(!t)return;
  avatarBtn.disabled=true;avatarBtn.textContent='保存中…';
  try{
   const p=cfg().combinations[t.comboIndex];if(!p)throw new Error('这条预设已不存在。');
   const thumb=await qlThumbFromSrc(t.url);p.avatar=await persistImageToTavern(thumb,'combo-avatar-'+(p.id||t.comboIndex));p.avatarUpdatedAt=Date.now();save();
   // 注意：这里故意不调 renderLibrary()——那会把整张组合列表连同这个刚展开的试画区域一起重建，
   // 区域会立刻被收起、这条提示也会写在一个马上被扔掉的旧节点上（等于白写，用户完全看不到）。
   // cfg() 每次都返回同一个持久对象，p 就是 s.combinations[i] 本体，上面「预览头像」小放大镜按钮
   // 绑定时闭包住的也是同一个 s，点击时会读到刚存的 p.avatar，不需要重新渲染列表就能生效。
   msg.textContent='已将试画结果设为「'+(p.name||'预设')+'」的头像；点上面的小放大镜可以预览。';
  }catch(error){msg.textContent='头像保存失败：'+(error?.message||error);}
  finally{avatarBtn.disabled=false;avatarBtn.textContent='设为头像';}
 };
}
function renderTheater(){
 const host=document.querySelector('#ql-theater-list');
 if(!host)return;
 try{qlTcBind();}catch(error){console.error('[拾帧] 小剧场创作区初始化失败',error);}
 host.innerHTML='';
 const s=cfg();
 // 自我修复：标题是收藏那一刻拍的快照，不会跟着正文变——如果是在旧版识别逻辑还有漏洞的时候
 // 收藏的，哪怕现在升级了代码，已经存下来的快照也不会自动补上标题。这里只对"消息本体还在当前
 // 聊天里"的记录做一次尝试性重新识别，找到了就补，找不到或不是当前聊天就不碰（换了聊天去读
 // getContext().chat 会读到风马牛不相及的消息，绝不能在那种情况下瞎补)。
 {let repaired=false;const ctxNow=getContext()||{};
  for(const r of s.records||[]){
   if(!r||!r.taskKey||r.messageIndex==null||r.eggTitle)continue;
   if(!(Array.isArray(r.eggBlocks)&&r.eggBlocks.length))continue;
   if(r.chatId&&ctxNow.chatId&&r.chatId!==ctxNow.chatId)continue;
   const fresh=qlEggSnapshotForImageRecord(r.messageIndex,r.taskKey);
   if(fresh?.title){r.eggTitle=fresh.title;repaired=true;}
  }
  if(repaired)save();}
 // 收回上一版"只要收藏进角色相册就显示"的改法——用户反馈只想看带彩蛋聊天室的，
 // 没有聊天室、只是单纯收藏的正文图片不要混进来（混进来之后显得有点挤，看着也乱）。
 // 只认真正有聊天室内容(eggBlocks 非空)的记录；单独只有标题、没有聊天室的也不收。
 // theaterHidden 是"从小剧场这个列表里移出"专用的标记，跟角色相册里的收藏状态互不影响——
 // 点"移出小剧场"不会取消收藏，图片还在角色相册里，只是不在小剧场列表里重复出现了。
 const allItems=(s.records||[]).filter(item=>item&&item.dataUrl&&Array.isArray(item.eggBlocks)&&item.eggBlocks.length&&!item.theaterHidden);
 const grouped=new Map();
 for(const item of allItems){const key=String(item.theaterGroupId||('legacy:'+String(item.id||item.taskKey||item.dataUrl)));if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(item);}
 const groupTime=group=>Math.max(0,...group.map(record=>Number(record?.at)||0));
 const groupKeyOf=group=>String(group[0]?.theaterGroupId||('legacy:'+String(group[0]?.id||group[0]?.taskKey||group[0]?.dataUrl)));
 const allGroups=[...grouped.values()].sort((a,b)=>groupTime(b)-groupTime(a));
 if(!allItems.length){
  const empty=document.createElement('p');empty.className='ql-muted';
  empty.textContent='还没有收藏过带彩蛋聊天室的图片。正文消息收藏图片时，如果那条消息带着彩蛋聊天室，会自动存一份快照到这里。';
  host.append(empty);
  return;
 }
 // 同一个角色的收藏可能被记成不同的键（序号/空/名字），新开聊天后角色序号或 ID 变了就会拆成
 //两份；角色相册页每次刷新都会做一次"统一成角色卡序号"的归并（见 history() 里的 canon()），这里
 // 照搬同一套逻辑，这样哪怕用户还没打开过角色相册页，小剧场这边的分组也不会被拆散。
 {const chars=getCharacterCards();let changed=false;
  const canon=r=>{const name=String(r.albumCharacterName||'').trim(),raw=String(r.albumCharacterKey??'').trim();if(!name||raw==='__user__')return raw;const hits=[];chars.forEach((ch,i)=>{if(String(ch?.name||'').trim()===name)hits.push(i);});if(hits.length!==1)return raw;return String(hits[0]);};
  for(const r of s.records||[]){if(!r||!r.albumCharacterName||!r.dataUrl)continue;
   const old=String(r.albumCharacterKey??'').trim(),k=canon(r);
   if(k&&k!==old&&old!==''){const oldName=s.albumNames?.[old];if(oldName&&!s.albumNames[k])s.albumNames[k]=oldName;}
   if(k&&k!==old){r.albumCharacterKey=k;changed=true;}}
  if(changed)save();}
 // 分组以"实际显示出来的角色相册名字"为准（而不是内部 key）：就算 key 因为上面提到的历史原因
 // 还是没完全统一，只要显示名字一样，用户看起来就是同一个角色，不应该在筛选里拆成两份。
 const keyOf=item=>String(item.albumCharacterKey||item.albumCharacterName||'current');
 const nameOf=item=>String(s.albumNames?.[keyOf(item)]||item.albumCharacterName||'当前角色').trim()||'未命名相册';
 const groupOrder=[],groupCount=new Map();
 for(const group of allGroups){const name=nameOf(group[0]);if(!groupCount.has(name)){groupOrder.push(name);groupCount.set(name,0);}groupCount.set(name,groupCount.get(name)+1);}
 if(qlTheaterFilterKey&&!groupCount.has(qlTheaterFilterKey))qlTheaterFilterKey='';
 if(groupOrder.length>1){
  const row=document.createElement('div');row.className='ql-theater-filter-row';
  const label=document.createElement('label');label.textContent='按角色相册筛选';label.htmlFor='ql-theater-filter-select';
  const select=document.createElement('select');select.id='ql-theater-filter-select';
  select.innerHTML='<option value="">全部 ('+allGroups.length+')</option>'+groupOrder.map(name=>'<option value="'+esc(name)+'">'+esc(name)+' ('+groupCount.get(name)+')</option>').join('');
  select.value=qlTheaterFilterKey||'';
  select.addEventListener('change',()=>{qlTheaterFilterKey=select.value;renderTheater();});
  row.append(label,select);
  host.append(row);
 }
 const groupsToRender=qlTheaterFilterKey?allGroups.filter(group=>nameOf(group[0])===qlTheaterFilterKey):allGroups;
 const activeGroupKey=host.dataset.theaterGroup||'';
 const activeGroup=activeGroupKey?groupsToRender.find(group=>groupKeyOf(group)===activeGroupKey):null;
 if(activeGroupKey&&!activeGroup)delete host.dataset.theaterGroup;
 if(!activeGroup){
  const shell=document.createElement('section');shell.className='ql-theater-gallery-shell ql-album-library-shell';
  const heading=document.createElement('div');heading.className='ql-album-library-heading';
  const title=document.createElement('div');title.className='ql-album-library-title';
  const h=document.createElement('h3');h.textContent='小剧场相册';
  const sub=document.createElement('span');sub.className='ql-album-library-subtitle';sub.textContent='按收藏时间排列 · 最新的在前';
  title.append(h,sub);
  const count=document.createElement('span');count.className='ql-album-library-count';count.textContent=groupsToRender.length+' 个故事';
  heading.append(title,count);shell.append(heading);
  const grid=document.createElement('div');grid.className='ql-album-grid ql-theater-album-grid';
  groupsToRender.forEach(group=>{
   const item=group[0],images=group.filter(record=>record.dataUrl).slice().sort((a,b)=>(Number(b.at)||0)-(Number(a.at)||0));
   const key=groupKeyOf(group),card=document.createElement('article');card.className='ql-album-card ql-theater-album-card';
   const open=document.createElement('button');open.type='button';open.className='ql-album-card-open ql-theater-album-open';open.setAttribute('aria-label','打开 '+(item.eggTitle||'小剧场'));
   const cover=document.createElement('span');cover.className='ql-album-card-cover';
   if(images[0]){const image=document.createElement('img');image.loading='lazy';image.src=images[0].dataUrl;image.alt='';cover.append(image);}
   else{const placeholder=document.createElement('span');placeholder.className='ql-album-cover-placeholder';placeholder.textContent='THEATER';cover.append(placeholder);}
   open.append(cover);
   const caption=document.createElement('span');caption.className='ql-album-card-caption';
   const name=document.createElement('strong');name.textContent=item.eggTitle||'未命名小剧场';
   const meta=document.createElement('span');const latest=images[0]?.at?new Date(Number(images[0].at)):null;
   meta.textContent=images.length+' 张画面'+(latest&&!Number.isNaN(latest.getTime())?' · '+latest.toLocaleDateString():'');
   caption.append(name,meta);open.append(caption);
   open.addEventListener('click',()=>{host.dataset.theaterGroup=key;renderTheater();});
   card.append(open);grid.append(card);
  });
  shell.append(grid);host.append(shell);
 }else{
  const back=document.createElement('button');back.type='button';back.className='menu_button ql-theater-detail-back';
  back.textContent='‹ 返回小剧场相册';back.addEventListener('click',()=>{delete host.dataset.theaterGroup;renderTheater();});
  host.append(back);
  [activeGroup].forEach(group=>{
   const item=group[0],images=group.filter(record=>record.dataUrl).slice().sort((a,b)=>(Number(b.at)||0)-(Number(a.at)||0));
   const card=document.createElement('div');card.className='ql-theater-card ql-card';
   const style=qlResolveAlbumStyle(item.eggAlbumStyle||s.chatAlbumStyle||'follow');
   if(item.eggTitle)card.append(qlMakeTitleBadge(item.eggTitle,item.eggAlbumStyle||s.chatAlbumStyle||'follow'));
   let imageIndex=0;
   if(images.length){
    const figure=document.createElement('figure');figure.className='ql-chat-image ql-album-'+style;
    const img=document.createElement('img');img.src=images[0].dataUrl;img.loading='lazy';
    // 条漫且挂了气泡时，点图片看到的应该是"拼好台词之后"的样子，不用每次都手动点"合成导出"才知道效果；
    // 没气泡或不是条漫就还是老样子，点开看原图。
    img.addEventListener('click',()=>{const rec=currentRecord();if(rec?.theaterStyleMode==='comic'&&Array.isArray(rec.bubbles)&&rec.bubbles.length)qlBubblePreview(img,rec);else openViewfinderImage(img.currentSrc||img.src);});
    figure.append(img);
    const {controls,edit:editBtn,reroll:rerollBtn,remove:deleteBtn}=qlCreateTheaterImageActionButtons({removeTitle:'从小剧场与相册记录中删除当前图片'});
    const {editor:tagEditor,textarea:tagInput,saveTag,cancelTag}=qlCreateTheaterTagEditor({hidden:true,ariaLabel:'当前图片 Tag'});
    const rerollStatus=document.createElement('div');rerollStatus.className='ql-theater-reroll-status';rerollStatus.setAttribute('role','status');rerollStatus.setAttribute('aria-live','polite');
    const currentRecord=()=>images[imageIndex];
    const loadCurrentTag=()=>{const record=currentRecord();const raw=String(record?.basePrompt||record?.prompt||'');tagInput.value=record?.theaterStyleMode==='comic'||/^\s*[\[【]\s*彩蛋/.test(raw)?raw:'[彩蛋]'+raw;};
    loadCurrentTag();
    editBtn.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();tagEditor.hidden=!tagEditor.hidden;if(!tagEditor.hidden)loadCurrentTag();});
    saveTag.addEventListener('click',()=>{const value=tagInput.value.trim();if(!value){tagInput.focus();return;}tagInput.value=value;tagEditor.hidden=true;const status=document.querySelector('#ql-tc-status');if(status)status.textContent=value===String(currentRecord()?.basePrompt||currentRecord()?.prompt||'').trim()?'Tag 已保存。':'Tag 已修改，点击重 Roll 才会生成新图片。';});
    cancelTag.addEventListener('click',()=>{loadCurrentTag();tagEditor.hidden=true;});
    rerollBtn.addEventListener('click',async event=>{
     event.preventDefault();event.stopPropagation();const record=currentRecord();if(!record||qlTcBusy)return;
     const prompt=String(tagInput.value||'').trim();if(!prompt){tagInput.focus();return;}
     const styleMode=record.theaterStyleMode==='comic'?'comic':'egg';
     const generation=resolveChatImageGeneration(prompt,getContext(),styleMode==='comic'?'':'egg');
     rerollStatus.hidden=false;rerollStatus.classList.add('is-loading');rerollStatus.textContent='正在重 Roll 中…';
     rerollBtn.disabled=true;
     // 重 Roll 不再原地覆盖这条记录——那样会导致"重roll几次只剩最后一张"，没法回看/对比，
     // 尺寸也会被锁死成最初那张的尺寸。改成往同一个小剧场分组里新增一张（跟首次收藏时一样），
     // 旧的图片继续留着，可以用左右箭头切换；尺寸不再传 sizeOverride，交给生成逻辑读取当前
     // 取景区的全局宽高设置（跟正文/取景区一致，切换尺寸后立刻对新图生效）。
     qlTcState={title:item.eggTitle||'',eggBlocks:[],panelTexts:Array.isArray(record.panelTexts)?record.panelTexts:[],prompt,renderedPrompt:String(record.basePrompt||record.prompt||prompt),url:'',generation,raw:'',sizeOverride:'',styleMode,mangaV5:!!record.theaterMangaV5,_qlCandidates:[],_qlIndex:-1,_renderHost:tagEditor,_inlineTheater:true,_inlineStatusEl:rerollStatus,_inlineRerollButton:rerollBtn,
      _appendToGroup:{groupId:item.theaterGroupId||null,legacyRecord:item,albumCharacterName:record.albumCharacterName,albumCharacterKey:record.albumCharacterKey,eggTitle:item.eggTitle||null,eggBlocks:item.eggBlocks||[],eggAlbumStyle:record.eggAlbumStyle||item.eggAlbumStyle||cfg().chatAlbumStyle||'follow',panelTexts:Array.isArray(record.panelTexts)?record.panelTexts:[]}};
     await qlTcReroll();
    });
    deleteBtn.addEventListener('click',event=>{
     event.preventDefault();event.stopPropagation();
     const record=currentRecord();if(!record)return;
     const records=cfg().records||[];
     const uid=qlUidOf(record);
     const live=(uid?records.find(item=>qlUidOf(item)===uid):null)||records.find(item=>item===record);
     if(!live)return;
     // 从小剧场删除图片不是销毁影像：转入底片缓存，并保留原故事快照以便之后恢复。
     if(live.albumCharacterName)live._theaterPreviousAlbumCharacterName=live.albumCharacterName;
     if(live.albumCharacterKey!=null)live._theaterPreviousAlbumCharacterKey=live.albumCharacterKey;
     delete live.albumCharacterName;delete live.albumCharacterKey;
     delete live.promptEntryId;delete live.sourcePromptEntryId;delete live.sourcePromptEntryAppliedAt;
     live.collection='cache';live.theaterHidden=true;
     save();history();renderTheater();
     status('图片已从小剧场移除，并转入底片缓存。');
    });
    figure.append(controls,tagEditor,rerollStatus);
    const refreshBubbles=()=>{const record=currentRecord();if(record?.theaterStyleMode==='comic')qlAttachBubbleLayer(figure,img,record);else qlBubbleClearLayer(figure);};
    if(images.length>1){
     const prev=qlCreateChatImageArrow('prev'),next=qlCreateChatImageArrow('next');
     const stepImage=delta=>{imageIndex=(imageIndex+delta+images.length)%images.length;img.src=images[imageIndex].dataUrl;if(!tagEditor.hidden)loadCurrentTag();refreshBubbles();};
     prev.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();stepImage(-1);});
     next.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();stepImage(1);});
     figure.append(prev,next);
    }
    applyChatTheme(figure);card.append(figure);
    refreshBubbles();
   }
   (item.eggBlocks||[]).forEach(block=>{card.append(qlBuildEggChat(block.room,block.messages,undefined,false,style));});
   const footerActions=document.createElement('div');footerActions.className='ql-theater-footer-actions';
   const removeBtn=document.createElement('button');removeBtn.type='button';removeBtn.className='menu_button ql-theater-remove';removeBtn.textContent='移出小剧场';
   removeBtn.addEventListener('click',()=>{
    for(const record of group)record.theaterHidden=true;save();delete host.dataset.theaterGroup;renderTheater();
   });
   footerActions.append(removeBtn);card.append(footerActions);host.append(card);
  });
 }
 const libBtn=document.querySelector('#ql-egg-avatar-lib-btn'),libHost=document.querySelector('#ql-egg-avatar-lib');
 if(libBtn&&libHost){
  libBtn.onclick=()=>{
   libHost.hidden=!libHost.hidden;
   libBtn.textContent=libHost.hidden?'头像库':'收起头像库';
   if(!libHost.hidden)renderEggAvatarLibrary();
  };
  if(!libHost.hidden)renderEggAvatarLibrary();
 }
}
function renderLibrary(){
 const s=cfg();
 renderViewfinderRoles();
 const prompts=$('#ql-prompts-list'),chars=$('#ql-characters-list'),presets=$('#ql-presets-list'),vibes=$('#ql-vibes-list');
 const characterSelect=$('#ql-character-card');
 if(characterSelect){
  const cards=getCharacterCards();
  const prior=characterSelect.value;
  const current=currentCharacter();
  characterSelect.innerHTML='<option value="">请选择角色卡</option><option value="__user__">用户外貌</option>'+cards.map((ch,i)=>'<option value="'+i+'">'+esc(ch?.name||ch?.avatar||('角色 '+(i+1)))+'</option>').join('');
  if(prior==='__user__')characterSelect.value='__user__';
  else if(cards.some((ch,i)=>String(i)===prior))characterSelect.value=prior;
  else if(activeCharacterCardKey==='__user__')characterSelect.value='__user__';
  else if(cards.some((ch,i)=>String(i)===activeCharacterCardKey))characterSelect.value=activeCharacterCardKey;
  else if(cards.some((ch,i)=>String(i)===current.id))characterSelect.value=current.id;
  else characterSelect.value='';
  if(!activeCharacterCardKey&&characterSelect.value)activeCharacterCardKey=characterSelect.value;
 }
 const promptFilter=$('#ql-prompt-filter');
 if(promptFilter){const prior=promptFilter.value;const categories=['单人','双人','BG','BL','GL','其他',...new Set((s.prompts||[]).map(p=>String(p.category||'其他').trim()).filter(Boolean))].filter((v,i,a)=>a.indexOf(v)===i);promptFilter.innerHTML='<option value="">全部分类</option>'+categories.map(c=>'<option value="'+esc(c)+'">'+esc(c)+'</option>').join('');if(categories.includes(prior))promptFilter.value=prior;}
 const filterValue=promptFilter?.value||'';
 let promptIdsMigrated=false;(s.prompts||[]).forEach((p,i)=>{if(!p.id){p.id='prompt-'+Date.now().toString(36)+'-'+i.toString(36)+'-'+Math.random().toString(36).slice(2,7);s.prompts[i]=p;promptIdsMigrated=true;}});if(promptIdsMigrated)save();
 if(prompts)prompts.innerHTML=(s.prompts||[]).map((p,i)=>({p,i})).filter(({p})=>!filterValue||String(p.category||'其他')===filterValue).map(({p,i})=>{const tags=String(p.promptZh||'').split(/[\s,，、/／|;；·]+/u).map(tag=>tag.trim()).filter(Boolean);const normalizePrompt=value=>String(value||'').trim().replace(/[\s,，、/／|;；·]+/gu,' ').toLowerCase();const targetPrompt=normalizePrompt(p.promptEn||p.prompt||'');const photos=(s.records||[]).filter(r=>recordBelongsToPromptGallery(r,p,s));return '<div class="ql-prompt-tile" data-prompt-entry="'+esc(p.id)+'"><button type="button" class="ql-prompt-thumb" data-prompt-edit="'+i+'" aria-label="编辑 '+esc(p.name)+'">'+(p.image?'<img loading="lazy" src="'+esc(p.image)+'" alt="">':'<span>无预览图</span>')+'</button>'+(libraryEditMode?'<label class="ql-bulk-check"><input type="checkbox" data-prompt-select="'+i+'" '+(selectedPrompts.has(i)?'checked':'')+'>选择</label>':'')+'<strong>'+esc(p.name)+'</strong>'+qlPromptSourceBadge(p)+(tags.length?'<div class="ql-prompt-tags">'+tags.map(tag=>'<span class="ql-prompt-tag">'+esc(tag)+'</span>').join('')+'</div>':'')+'<div class="ql-prompt-tile-actions"><button class="menu_button" data-prompt-roll="'+i+'">应用</button><button class="menu_button" data-prompt-edit="'+i+'">编辑</button><button class="menu_button" data-prompt-gallery="'+i+'">图集</button></div><div class="ql-prompt-gallery" data-prompt-gallery-panel="'+i+'" hidden></div></div>';}).join('')||'<p class="ql-muted">暂无符合条件的提示词</p>';
 if(chars){
  const cards=getCharacterCards();
  const records=s.characters||[];
  const select=$('#ql-character-card');
  const key=String(select?.value||activeCharacterCardKey||'');
  const isUserAppearance=key==='__user__';
  const card=!isUserAppearance&&key!==''?cards[Number(key)]:null;
  const cardName=String(card?.name||card?.avatar||'');
  const cardAvatar=String(card?.avatar||'');
  const selectedRecords=records.map((p,index)=>({p,index})).filter(({p})=>{
   if(isUserAppearance)return String(p.characterKey??'')==='__user__';
   if(!card)return false;
   const hasKey=p.characterKey!=null&&p.characterKey!=='';
   const hasAvatar=!!String(p.characterAvatar||'').trim();
   // 跟 qlEntryMatchesCard 保持同一套优先级（avatar 优先、其次下标），避免角色卡重名
   // 或酒馆角色卡顺序漂移时，同一条词条在两张卡下都显示——删一边会把共享的同一个对象
   // 删掉，另一边也跟着消失，就是这么来的。
   if(hasKey||hasAvatar)return qlEntryMatchesCard(p,key,cardAvatar);
   // 真正没绑定过角色卡、也没记录 avatar 的老词条，才退回按名字兜底匹配（兼容早期数据）。
   return Boolean(cardName&&String(p.characterName||'')===cardName);
  });
  const userPanel='<div class="ql-character-role-panel"><h4>用户外貌分组</h4><p class="ql-muted">在这个分组中添加多个用户形象；每个条目都有独立名称与外貌提示词，取景区会按条目名称提供选择。</p><button type="button" class="menu_button ql-character-add" data-character-add>＋ 新建用户外貌</button>'+(selectedRecords.map(({p,index})=>'<div class="ql-record ql-library-record">'+(libraryEditMode?'<label class="ql-bulk-check"><input type="checkbox" data-character-select="'+index+'" '+(selectedCharacters.has(index)?'checked':'')+'>选择</label>':'')+''+(p.thumb?'<img class="ql-char-thumb-s" alt="头像" src="'+esc(p.thumb)+'" data-full="'+esc(p.thumbFull||'')+'">':'')+'<div class="ql-character-role-heading"><strong>'+esc(p.name||'未命名用户外貌')+'</strong><small>'+esc(p.appearance?'已填写生图词':'尚未填写生图词')+'</small></div><div class="ql-row"><button class="menu_button" data-character-apply="'+index+'">追加生图词</button><button class="menu_button" data-character-edit="'+index+'">编辑</button><button class="menu_button" data-character-delete="'+index+'">删除词条</button></div></div>').join('')||'<p class="ql-muted">这个分组还没有用户外貌条目，点击「新建用户外貌」添加。</p>')+'</div>';
  if(characterLibraryViewAll){
   // 不按选中的角色卡过滤，列出全部词条并按「实际所属角色卡」分组——忘了当初是在哪张卡里
   // 写的外貌，从这里直接找就行，不用一张张卡去翻。
   const groups=new Map();
   records.forEach((p,index)=>{if(!p||typeof p!=='object')return;const label=qlResolveEntryCardLabel(p,cards);if(!groups.has(label))groups.set(label,[]);groups.get(label).push({p,index});});
   const renderEntry=({p,index})=>'<div class="ql-record ql-library-record">'+(libraryEditMode?'<label class="ql-bulk-check"><input type="checkbox" data-character-select="'+index+'" '+(selectedCharacters.has(index)?'checked':'')+'>选择</label>':'')+(p.thumb?'<img class="ql-char-thumb-s" alt="头像" src="'+esc(p.thumb)+'" data-full="'+esc(p.thumbFull||'')+'">':'')+'<div class="ql-character-role-heading"><strong>'+esc(p.name||p.characterName||'未命名')+'</strong><small>'+esc(p.appearance?'已填写生图词':'尚未填写生图词')+'</small></div><div class="ql-row"><button class="menu_button" data-character-apply="'+index+'">追加生图词</button><button class="menu_button" data-character-edit="'+index+'">编辑</button><button class="menu_button" data-character-delete="'+index+'">删除词条</button></div></div>';
   chars.innerHTML=records.length?('<p class="ql-muted">全部角色词条，按实际所属角色卡分组；想回到只看一张卡，再点一次「返回当前角色卡」。</p>'+[...groups.entries()].map(([label,items])=>'<div class="ql-character-role-panel"><h4>'+esc(label)+' <span class="ql-muted">（'+items.length+' 条）</span></h4>'+items.map(renderEntry).join('')+'</div>').join('')):'<p class="ql-muted">角色词库是空的。</p>';
  }else if(!characterLibraryStarted){
   chars.innerHTML=isUserAppearance?userPanel:(card?'<div class="ql-character-role-panel"><h4>已选择：'+esc(cardName||'未命名角色卡')+'</h4><p class="ql-muted">点击「开始编辑」后查看这张卡的角色词条。</p></div>':'<p class="ql-muted">请选择一张角色卡或「用户外貌」，再点击「开始编辑」。</p>');
  }else if(isUserAppearance){
   chars.innerHTML=userPanel;
  }else if(!card){
   chars.innerHTML='<p class="ql-muted">请先选择一张有效的角色卡。</p>';
  }else{
   chars.innerHTML='<div class="ql-character-role-panel"><h4>'+esc(cardName)+' 的角色词库</h4><button type="button" class="menu_button ql-character-add" data-character-add>＋ 新建角色词条</button>'+(selectedRecords.map(({p,index})=>'<div class="ql-record ql-library-record">'+(libraryEditMode?'<label class="ql-bulk-check"><input type="checkbox" data-character-select="'+index+'" '+(selectedCharacters.has(index)?'checked':'')+'>选择</label>':'')+''+(p.thumb?'<img class="ql-char-thumb-s" alt="头像" src="'+esc(p.thumb)+'" data-full="'+esc(p.thumbFull||'')+'">':'')+'<div class="ql-character-role-heading"><strong>'+esc(p.name||'未命名角色')+'</strong><small>'+esc(p.appearance?'已填写生图词':'尚未填写生图词')+'</small></div><div class="ql-row"><button class="menu_button" data-character-apply="'+index+'">追加生图词</button><button class="menu_button" data-character-edit="'+index+'">编辑</button><button class="menu_button" data-character-delete="'+index+'">删除词条</button></div></div>').join('')||'<p class="ql-muted">这张角色卡还没有角色词条。</p>')+'</div>';
  }
  chars.querySelectorAll('[data-character-add]').forEach(button=>button.addEventListener('click',()=>{
   delete $('#ql-character-save').dataset.edit;
   $('#ql-character-save').textContent='保存角色词条';$('#ql-character-name').readOnly=false;
   $('#ql-character-name').value='';
   $('#ql-character-appearance').value='';$('#ql-character-gender').value='';qlEditThumb='';qlEditFull='';qlShowEditThumb();qlEditOutfits=[];qlRenderOutfits();
   $('#ql-character-editor').hidden=false;
   $('#ql-character-status').textContent=isUserAppearance?'为「用户外貌」分组新增外貌条目。':'为「'+(cardName||'当前角色卡')+'」新增角色词条。';
   $('#ql-character-editor').scrollIntoView({behavior:'smooth',block:'start'});
  }));
 }
 if(presets){const batch=$('#ql-presets-batch');if(batch)batch.hidden=!presetBatchMode;const presetsCount=$('#ql-presets-list-count');if(presetsCount)presetsCount.textContent='（共 '+(s.presets||[]).length+' 条）';presets.innerHTML=(s.presets||[]).map((p,i)=>'<div class="ql-record ql-preset-compact'+(presetBatchMode?' ql-preset-selectable':'')+(selectedPresets.has(i)?' is-selected':'')+'" data-preset-card="'+i+'" '+(presetBatchMode?'role="button" tabindex="0" aria-pressed="'+String(selectedPresets.has(i))+'"':'')+'><div class="ql-preset-compact-info"><strong>'+esc(p.name||('画师串 '+(i+1)))+'</strong><p class="ql-muted">正向 '+(p.positive?'已设置':'空')+' · 负向 '+(p.negative?'已设置':'未设置')+'</p></div>'+(presetBatchMode?'':'<div class="ql-preset-compact-actions"><button type="button" class="menu_button" data-preset-edit="'+i+'">编辑</button><button type="button" class="menu_button" data-preset-duplicate="'+i+'">复制</button><button type="button" class="menu_button" data-preset-delete="'+i+'">删除</button></div>')+'</div>').join('')||'<p class="ql-muted">暂无画师串。</p>';presets.querySelectorAll('[data-preset-card]').forEach(card=>{const toggle=()=>{if(!presetBatchMode)return;const i=Number(card.dataset.presetCard);if(selectedPresets.has(i))selectedPresets.delete(i);else selectedPresets.add(i);renderLibrary();};card.addEventListener('click',event=>{if(!presetBatchMode||event.target.closest('button'))return;toggle();});card.addEventListener('keydown',event=>{if(!presetBatchMode||!['Enter',' '].includes(event.key))return;event.preventDefault();toggle();});});}
 const editorSelect=$('#ql-preset-edit-select');
 if(editorSelect){const old=editorSelect.value;editorSelect.innerHTML='<option value="">画师串名称</option>'+(s.presets||[]).map((p,i)=>'<option value="'+i+'">'+esc(p.name||('画师串 '+(i+1)))+'</option>').join('');if(old!==''&&s.presets[Number(old)])editorSelect.value=old;}
 qlRenderVibeArea();
 renderActiveVibes();renderActivePresets();renderActiveArtists();renderActiveConfigMode();renderBindings();
 const fillCombos=()=>{const a=$('#ql-combo-artist'),v=$('#ql-combo-vibe'),b=$('#ql-bind-preset');if(a){const old=a.value;a.innerHTML='<option value="-1">不使用画师串</option>'+s.presets.map((x,i)=>'<option value="'+i+'">'+esc(x.name||('画师串 '+(i+1)))+'</option>').join('');if([...a.options].some(o=>o.value===old))a.value=old;}if(v){const old=v.value;v.innerHTML='<option value="-1">不使用 Vibe</option>'+s.vibes.map((x,i)=>'<option value="'+i+'">'+esc(x.name||('Vibe '+(i+1)))+'</option>').join('');if([...v.options].some(o=>o.value===old))v.value=old;}if(b){const old=b.value;b.innerHTML='<option value="-1">跟随通用预设</option>'+s.combinations.map((x,i)=>'<option value="'+i+'">'+esc(x.name||('组合 '+(i+1)))+'</option>').join('');if([...b.options].some(o=>o.value===old))b.value=old;}};
 fillCombos();const comboHost=$('#ql-combos-list');if(comboHost){comboHost.innerHTML=s.combinations.map((x,i)=>'<div class="ql-combo-record"><div class="ql-combo-record-head">'+(x.avatar?'<img class="ql-combo-avatar-thumb" src="'+esc(x.avatar)+'" alt="" data-combo-preview="'+i+'">':'')+'<strong>'+esc(x.name||('组合 '+(i+1)))+'</strong><button type="button" class="ql-preset-preview-icon" data-combo-preview="'+i+'" aria-label="预览头像" title="预览头像"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 5 5"/></svg></button></div><div class="ql-combo-materials"><div class="ql-combo-material"><span>画师串</span>'+esc(s.presets[x.artistIndex]?.name||'未使用')+'</div><div class="ql-combo-material"><span>VIBE</span>'+esc(s.vibes[x.vibeIndex]?.name||'未使用')+'</div></div><div class="ql-row"><button type="button" class="menu_button" data-combo-edit="'+i+'">编辑</button><button type="button" class="menu_button" data-combo-delete="'+i+'">删除</button><button type="button" class="menu_button" data-combo-try="'+i+'">试画</button></div><div class="ql-card-sub ql-combo-try-box" data-combo-try-box="'+i+'" hidden><label>正向补充提示词</label><textarea class="ql-combo-try-pos" rows="3" placeholder="角色、动作、服装、场景、构图……"></textarea><label>负向补充提示词</label><textarea class="ql-combo-try-neg" rows="2" placeholder="这次不希望出现的内容"></textarea><label>生成尺寸</label><select class="ql-combo-try-size"><option value="">跟随当前尺寸</option></select><button type="button" class="menu_button ql-combo-try-draw">试画一张</button><p class="ql-muted ql-combo-try-status" role="status">固定使用这条预设绑定的画师串与 Vibe，不会读取取景区当前配置；出图后不会自动存底片。</p><img class="ql-combo-try-img" alt="" hidden style="max-width:100%;border-radius:10px"><div class="ql-row ql-combo-try-actions" hidden><button type="button" class="menu_button ql-combo-try-save">存到底片</button><button type="button" class="menu_button ql-combo-try-avatar">设为头像</button></div></div></div>').join('')||'<p class="ql-muted">暂无组合。</p>';comboHost.querySelectorAll('[data-combo-edit]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.comboEdit),x=s.combinations[i];refreshComboVibeOptions();$('#ql-combo-name').value=x.name||'';$('#ql-combo-artist').value=String(x.artistIndex??-1);$('#ql-combo-vibe').value=String(x.vibeIndex??-1);$('#ql-combo-editor').hidden=false;$('#ql-combo-save').dataset.edit=String(i);$('#ql-combo-save').textContent='保存修改';$('#ql-combo-editor').scrollIntoView({behavior:'smooth',block:'nearest'});});comboHost.querySelectorAll('[data-combo-delete]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.comboDelete);s.combinations.splice(i,1);qlShiftComboRefs(s,n=>n===i?-1:(n>i?n-1:n));save();renderLibrary();renderBindings();renderActivePresets();});
 comboHost.querySelectorAll('[data-combo-try]').forEach(button=>{button.onclick=event=>{event.preventDefault();event.stopPropagation();const index=Number(button.getAttribute('data-combo-try'));const box=comboHost.querySelector('[data-combo-try-box="'+index+'"]');try{qlToggleComboTryBox(index,box);}catch(error){console.error('[拾帧] 展开预设试画区域失败',error);status('展开试画区域失败：'+(error?.message||error));}};});
 // 之前自己另起炉灶（document.createElement('dialog')+手写样式）搭了一个独立的预览弹窗（qlShowPresetImage），
 // 结果在她的环境里出现"设为头像成功，但点小放大镜毫无反应、也不报错"——查不出她那边具体卡在哪一步，
 // 干脆弃用这条自建弹窗，改用取景区放大图既有的 openViewfinderImage（她那边取景区放大一直工作正常，
 // 同一套 dialog+showModal 写法，但走的是已经验证过的路径）。同时在列表里直接显示一张小缩略图，
 // 不用点进弹窗也能看到头像有没有设成功。
 comboHost.querySelectorAll('[data-combo-preview]').forEach(b=>b.onclick=()=>{const x=s.combinations[Number(b.dataset.comboPreview)];if(!x)return;if(!x.avatar){status('这条预设还没有头像，请先试画并设为头像。');return;}openViewfinderImage(x.avatar);});}
 prompts?.querySelectorAll('[data-prompt-select]').forEach(b=>b.onchange=()=>{const i=Number(b.dataset.promptSelect);if(b.checked)selectedPrompts.add(i);else selectedPrompts.delete(i);b.closest('.ql-bulk-check')?.classList.toggle('is-checked',b.checked);b.closest('.ql-record,.ql-library-record,article,li')?.classList.toggle('is-selected',b.checked);});
 prompts?.querySelectorAll('[data-prompt-roll]').forEach(b=>b.onclick=()=>{const p=s.prompts[+b.dataset.promptRoll];$('#ql-prompt').value=String(p.promptEn||p.prompt||'');s.activePromptEntryId=p.id||null;s.activePromptEntryAppliedAt=Date.now();s.viewfinderPromptUnlinked=false;save();read();syncViewfinderAlbumTargets();$('#shizhen-panel .ql-tab[data-page="generate"]')?.click();status('已应用提示词：'+p.name+'。生成的图片会归入这条提示词的图集。');});
  prompts?.querySelectorAll('[data-prompt-gallery]').forEach(button=>button.onclick=()=>{
  const promptIndex=Number(button.dataset.promptGallery),settings=cfg(),promptEntry=settings.prompts[promptIndex];
  if(!promptEntry)return;
  const root=$('#shizhen-panel');
  if(!root)return;
  const normalizePrompt=value=>String(value||'').trim().replace(/[\s,，、/／|;；·]+/gu,' ').toLowerCase();
  const targetPrompt=normalizePrompt(promptEntry.promptEn||promptEntry.prompt||'');
  const galleryId=String(promptEntry.id||('prompt-index-'+promptIndex));
  (settings.records||[]).forEach(qlUidOf);
  let items=(settings.records||[]).map((record,cacheIndex)=>({...record,_cacheIndex:cacheIndex})).filter(record=>recordBelongsToPromptGallery(record,promptEntry,settings));
  root.dataset.activePromptGalleryId=galleryId;
  root.dataset.activePromptGalleryIndex=String(promptIndex);
  const title=$('#ql-prompt-gallery-title'),description=$('#ql-prompt-gallery-description'),content=$('#ql-prompt-gallery-content');
  if(title)title.textContent=(promptEntry.name||'未命名提示词')+' · 图集';
  if(description)description.textContent='点击照片查看现有影像详情与提示词，再点击详情中的图片可放大查看。';
  if(content){
   const pageSize=6;
   let pageCount=Math.max(1,Math.ceil(items.length/pageSize));
   const renderPromptGalleryPage=page=>{
    const currentRecords=cfg().records||[];
    currentRecords.forEach(qlUidOf);
    items=currentRecords.map((record,cacheIndex)=>({...record,_cacheIndex:cacheIndex})).filter(record=>recordBelongsToPromptGallery(record,promptEntry,cfg()));
    pageCount=Math.max(1,Math.ceil(items.length/pageSize));
    const safePage=Math.max(0,Math.min(pageCount-1,Number(page)||0));
    const photoButton=record=>'<article class="ql-cache-tile ql-album-photo"><button type="button" class="ql-cache-image" data-prompt-record="'+record._cacheIndex+'" aria-label="查看照片"><img loading="lazy" src="'+esc(record.thumb||record.dataUrl||'')+'" alt="相册照片"></button><button type="button" class="ql-cache-favorite is-favorite" data-prompt-unfav="'+record._cacheIndex+'" aria-label="移回底片" title="移回底片">×</button></article>';
    content.innerHTML=renderAlbumToolbarMarkup({backAttribute:'data-prompt-gallery-back',backLabel:'返回提示词库',eyebrow:'PHOTO ALBUM',title:(promptEntry.name||'未命名提示词')+' 图集',count:items.length})+'<div class="ql-album-paper is-spread">'+(items.length?renderAlbumSpreadMarkup({items,page:safePage,photoMarkup:photoButton,stepAttribute:'data-prompt-gallery-step'}):'<div class="ql-album-empty-book"><div class="ql-album-empty-cover"><span>PHOTO ALBUM</span><strong>这本图集还没有照片</strong><small>应用该提示词生成图片后，关联的影像会自动收录在这里，不需要进入影像缓存。</small></div></div>')+'</div>'
    qlPatchMissingThumbs(content,items.slice(safePage*pageSize,safePage*pageSize+pageSize),'data-prompt-record');
    content.querySelector('[data-prompt-gallery-back]')?.addEventListener('click',()=>{
     root.querySelectorAll('button.ql-tab').forEach(item=>{const active=item.dataset.page==='wordbank';item.classList.toggle('active',active);item.setAttribute('aria-selected',String(active));});
     root.querySelectorAll('[data-page-panel]').forEach(node=>{const active=node.dataset.pagePanel==='wordbank';node.hidden=!active;node.classList.toggle('active',active);});
     const tab=root.querySelector('button.ql-subtab[data-subpage="prompt-library"]');
     if(tab){const scope=tab.closest('.ql-page')||root;scope.querySelectorAll('button.ql-subtab').forEach(item=>{const active=item===tab;item.classList.toggle('active',active);item.setAttribute('aria-selected',String(active));});scope.querySelectorAll('[data-subpage-panel]').forEach(node=>{const active=node.dataset.subpagePanel==='prompt-library';node.hidden=!active;node.classList.toggle('active',active);});}
    });
    content.querySelectorAll('[data-prompt-gallery-step]').forEach(button=>button.addEventListener('click',()=>renderPromptGalleryPage(safePage+Number(button.dataset.promptGalleryStep))));
    content.querySelectorAll('[data-prompt-unfav]').forEach(btn=>btn.addEventListener('click',event=>{
     event.preventDefault();event.stopPropagation();
     const live=cfg().records?.[Number(btn.dataset.promptUnfav)];if(!live)return;
     live.promptGalleryExcludedIds=Array.isArray(live.promptGalleryExcludedIds)?live.promptGalleryExcludedIds:[];
     if(!live.promptGalleryExcludedIds.includes(galleryId))live.promptGalleryExcludedIds.push(galleryId);
     delete live.albumCharacterName;delete live.albumCharacterKey;delete live.promptEntryId;delete live.sourcePromptEntryId;delete live.sourcePromptEntryAppliedAt;live.collection='cache';
     save();status('已移回底片。');renderPromptGalleryPage(safePage);
    }));
    content.querySelectorAll('[data-prompt-record]').forEach(photo=>photo.addEventListener('click',()=>{
     const record=items.find(item=>item._cacheIndex===Number(photo.dataset.promptRecord));
     if(!record?.dataUrl)return;
     history();
     const cacheHost=$('#ql-history');
     if(cacheHost?.openDetail)cacheHost.openDetail(qlResolveRecordIndex(record.uid,record._cacheIndex),{promptId:galleryId,onChange:()=>renderPromptGalleryPage(safePage)});
    }));
   };
   renderPromptGalleryPage(0);
  }
  root.querySelectorAll('button.ql-tab').forEach(item=>{const active=item.dataset.page==='prompt-gallery';item.classList.toggle('active',active);item.setAttribute('aria-selected',String(active));});
  root.querySelectorAll('[data-page-panel]').forEach(node=>{const active=node.dataset.pagePanel==='prompt-gallery';node.hidden=!active;node.classList.toggle('active',active);});
  const galleryPage=root.querySelector('[data-page-panel="prompt-gallery"]');if(galleryPage)galleryPage.scrollTop=0;
 });
 prompts?.querySelectorAll('[data-prompt-edit]').forEach(b=>b.onclick=()=>{const p=s.prompts[+b.dataset.promptEdit];$('#ql-prompt-editor').hidden=false;$('#ql-prompt-add').hidden=true;$('#ql-prompt-name').value=p.name||'';const standard=['单人','双人','BG','BL','GL','其他'];if(standard.includes(p.category||'')){$('#ql-prompt-category').value=p.category;$('#ql-prompt-category-custom').value='';$('#ql-prompt-category-custom').hidden=true;}else{$('#ql-prompt-category').value='自定义';$('#ql-prompt-category-custom').value=p.category||'';$('#ql-prompt-category-custom').hidden=false;}$('#ql-library-prompt-zh').value=p.promptZh||'';$('#ql-library-prompt-en').value=p.promptEn||p.prompt||'';qlSetPromptSourceFields(p.source,p.sourceNote);const imagePreview=$('#ql-library-image-preview');if(imagePreview){imagePreview.dataset.image=p.image||'';imagePreview.innerHTML=p.image?'<img src="'+esc(p.image)+'" alt="提示词预览图">':'<span class="ql-muted">尚未添加预览图</span>';}$('#ql-prompt-save').dataset.edit=String(+b.dataset.promptEdit);$('#ql-prompt-save').textContent='保存修改';$('#ql-prompt-editor').scrollIntoView({behavior:'smooth',block:'start'});});
  prompts?.querySelectorAll('[data-prompt-delete]').forEach(b=>b.onclick=()=>{s.prompts.splice(+b.dataset.promptDelete,1);save();renderLibrary();});
 chars?.querySelectorAll('[data-character-select]').forEach(b=>b.onchange=()=>{const i=Number(b.dataset.characterSelect);if(b.checked)selectedCharacters.add(i);else selectedCharacters.delete(i);});
  chars?.querySelectorAll('[data-character-apply]').forEach(b=>b.onclick=()=>{const p=s.characters[+b.dataset.characterApply];$('#ql-prompt').value=[$('#ql-prompt').value.trim(),p.appearance].filter(Boolean).join(', ');read();
  // 追加的这条外貌词绑定着某张角色卡（或用户外貌分组）时，把「收藏目标相册」顺手改成对应的相册——
  // 不用再手动选一遍再点保存；没绑定角色卡的通用词条不碰这个默认值，保持原样。
  let appliedAlbumTip='';
  if(p.characterKey!=null&&String(p.characterKey)!==''){
   const key=String(p.characterKey);cfg().viewfinderAlbumTargetKey=key;save();syncViewfinderAlbumTargets();
   const select=$('#ql-result-album-target'),albumName=[...(select?.options||[])].find(option=>option.value===key)?.textContent;
   appliedAlbumTip=albumName?'，收藏目标相册已切到「'+albumName+'」':'';
  }
  status('已追加角色外貌词：'+p.name+appliedAlbumTip);});
 chars?.querySelectorAll('[data-character-edit]').forEach(b=>b.onclick=()=>{const p=s.characters[+b.dataset.characterEdit],select=$('#ql-character-card');if(select)select.value=p.characterKey==null?'':String(p.characterKey);$('#ql-character-name').value=p.name||p.characterName||'';$('#ql-character-appearance').value=p.appearance||'';$('#ql-character-gender').value=p.gender==='male'||p.gender==='female'?p.gender:'';qlEditThumb=p.thumb||'';qlEditFull=p.thumbFull||'';qlShowEditThumb();qlEditOutfits=Array.isArray(p.outfits)?p.outfits.map(o=>({...o})):[];qlRenderOutfits();$('#ql-character-editor').hidden=false;$('#ql-character-save').dataset.edit=String(+b.dataset.characterEdit);$('#ql-character-save').textContent='保存修改';$('#ql-character-status').textContent='正在编辑：'+(p.name||p.characterName||'未命名角色');$('#ql-character-editor').scrollIntoView({behavior:'smooth',block:'start'});});
  chars?.querySelectorAll('[data-character-delete]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.characterDelete);if(!Number.isInteger(i)||i<0||!s.characters[i])return;s.characters.splice(i,1);for(const role of s.viewfinderRoles||[]){const selected=Number(role.libraryIndex);if(selected===i){role.libraryIndex=-1;}else if(selected>i)role.libraryIndex=selected-1;}save();renderLibrary();});
 presets?.querySelectorAll('[data-preset-apply]').forEach(b=>b.onclick=()=>{const i=+b.dataset.presetApply,p=s.presets[i];s.activeConfigMode='separate';s.activeComboIndex=-1;s.activePresetIndex=i;renderActivePresets();renderActiveArtists();renderActiveConfigMode();syncViewfinderNegativeFromActiveArtist();save();status('已单独选中画师串：'+p.name+'。');});
 const loadPresetForEdit=index=>{const p=s.presets[index];if(!p)return;$('#ql-preset-editor').hidden=false;$('#ql-preset-edit-select').value=String(index);$('#ql-preset-name').value=p.name||'';$('#ql-preset-positive').value=p.positive||'';$('#ql-preset-negative').value=p.negative||'';$('#ql-preset-save').dataset.edit=String(index);$('#ql-preset-save').textContent='保存修改';};
  presets?.querySelectorAll('[data-preset-edit]').forEach(b=>b.onclick=()=>loadPresetForEdit(+b.dataset.presetEdit));
  // 复制：追加到列表末尾而不是插到原位置后面，这样不会挪动其他画师串的下标，
  // 组合（combinations）里按下标记的 artistIndex 不会被带歪。复制出来的这份换个新 id，
  // 改坏了也不影响原版，原版还在原来的位置。
  presets?.querySelectorAll('[data-preset-duplicate]').forEach(b=>b.onclick=()=>{const i=+b.dataset.presetDuplicate,src=s.presets[i];if(!src)return;const label=src.name||('画师串 '+(i+1));const clone={...src,id:qlUid(),name:label+' 副本',updatedAt:Date.now()};s.presets.push(clone);save();renderLibrary();status('已复制画师串「'+label+'」，新的一份在列表末尾，放心改。');});
  $('#ql-preset-edit-select').onchange=()=>{const value=$('#ql-preset-edit-select').value;if(value===''){delete $('#ql-preset-save').dataset.edit;$('#ql-preset-save').textContent='保存画师串组合';$('#ql-preset-name').value='';$('#ql-preset-positive').value='';$('#ql-preset-negative').value='';$('#ql-preset-editor').hidden=true;return;}loadPresetForEdit(Number(value));};
  const refreshComboVibeOptions=()=>{const select=$('#ql-combo-vibe');if(!select)return;const s=cfg(),prior=select.value;select.innerHTML='<option value="-1">不使用 Vibe</option>'+s.vibes.map((v,i)=>'<option value="'+i+'">'+esc(v.name||('Vibe '+(i+1)))+'</option>').join('');if([...select.options].some(option=>option.value===prior))select.value=prior;};const comboVibeSelect=$('#ql-combo-vibe');if(comboVibeSelect){comboVibeSelect.onfocus=refreshComboVibeOptions;comboVibeSelect.onpointerdown=refreshComboVibeOptions;}
  $('#ql-combo-new').onclick=()=>{refreshComboVibeOptions();delete $('#ql-combo-save').dataset.edit;$('#ql-combo-save').textContent='保存组合';$('#ql-combo-name').value='';$('#ql-combo-artist').value='-1';$('#ql-combo-vibe').value='-1';$('#ql-combo-editor').hidden=false;$('#ql-combo-name').focus();};$('#ql-combo-cancel').onclick=()=>{$('#ql-combo-editor').hidden=true;delete $('#ql-combo-save').dataset.edit;$('#ql-combo-save').textContent='保存组合';};$('#ql-combo-save').onclick=()=>{const name=$('#ql-combo-name').value.trim();if(!name){status('请填写组合名称。');return;}const edit=$('#ql-combo-save').dataset.edit,previous=edit!==undefined?s.combinations[Number(edit)]:null;const item={...(previous&&typeof previous==='object'?previous:{}),name,artistIndex:Number($('#ql-combo-artist').value),vibeIndex:Number($('#ql-combo-vibe').value),updatedAt:Date.now()};if(previous&&Number(previous.vibeIndex??-1)!==Number(item.vibeIndex)){delete item.vibeStrength;delete item.vibeStrengths;}if(edit!==undefined)s.combinations[Number(edit)]=item;else{s.combinations.unshift(item);qlShiftComboRefs(s,n=>n+1);}delete $('#ql-combo-save').dataset.edit;$('#ql-combo-save').textContent='保存组合';$('#ql-combo-editor').hidden=true;save();renderLibrary();renderActivePresets();renderBindings();status('组合已保存：'+name);};$('#ql-preset-new').onclick=()=>{ $('#ql-preset-editor').hidden=false;$('#ql-preset-edit-select').value='';delete $('#ql-preset-save').dataset.edit;$('#ql-preset-save').textContent='保存画师串组合';$('#ql-preset-name').value='';$('#ql-preset-positive').value='';$('#ql-preset-negative').value='';$('#ql-preset-name').focus();};
  presets?.querySelectorAll('[data-preset-delete]').forEach(b=>b.onclick=()=>{s.presets.splice(+b.dataset.presetDelete,1);save();renderLibrary();});
  
  

}

function collectVibeItems(data,fileName='Vibe 导入',out=[],seen=new WeakSet()){
 if(!data||typeof data!=='object'||seen.has(data))return out;
 seen.add(data);
 if(Array.isArray(data)){for(const item of data)collectVibeItems(item,fileName,out,seen);return out;}
 const name=String(data.name||data.title||data.label||data.filename||fileName||'导入的 Vibe').trim();
 const canonical=data.identifier==='novelai-vibe-transfer';
 const directEntries=Array.isArray(data.entries)?data.entries:(Array.isArray(data.images)?data.images:(Array.isArray(data.references)?data.references:(Array.isArray(data.vibeData)?data.vibeData:(Array.isArray(data.vibes)?data.vibes:(Array.isArray(data.items)?data.items:null)))));
 if(!canonical&&directEntries&&directEntries.length&&directEntries.some(x=>x&&typeof x==='object'&&('image' in x||'raw' in x||'encoding' in x||'identifier' in x||'encodings' in x))){out.push({name,raw:data,entries:directEntries,source:'group'});return out;}
 if(canonical){
  out.push({name,raw:data,source:'novelai-vibe-transfer'});
  return out;
 }
 const groupKeys=/^(?:vibes?|vibeGroups?|groups|参考图组|参考组|氛围转移)$/i;
 for(const [key,value] of Object.entries(data)){
  if(Array.isArray(value)&&groupKeys.test(key)){
   for(const [index,item] of value.entries()){
    if(!item||typeof item!=='object')continue;
    const itemName=String(item.name||item.title||item.label||('Vibe '+(index+1))).trim();
    const entries=Array.isArray(item.entries)?item.entries:(Array.isArray(item.images)?item.images:(Array.isArray(item.references)?item.references:(Array.isArray(item.vibeData)?item.vibeData:(Array.isArray(item.vibes)?item.vibes:(Array.isArray(item.items)?item.items:null)))));
    if(entries){
     out.push({name:itemName,raw:item,entries,source:'group'});
    }else{
     const before=out.length;collectVibeItems(item,itemName,out,seen);
     if(out.length===before&&extractUsableVibe(item))out.push({name:itemName,raw:item,source:'group-item'});
    }
   }
   continue;
  }
  if(value&&typeof value==='object')collectVibeItems(value,name,out,seen);
 }

 return out;
}

async function readVibeArchiveJson(file){const buffer=await file.arrayBuffer(),view=new DataView(buffer),bytes=new Uint8Array(buffer),out=[];const u16=o=>view.getUint16(o,true),u32=o=>view.getUint32(o,true);const decoder=new TextDecoder();for(let p=0;p+46<=bytes.length;){if(u32(p)!==0x02014b50){p++;continue;}const method=u16(p+10),compressed=u32(p+20),nameLen=u16(p+28),extraLen=u16(p+30),commentLen=u16(p+32),localOffset=u32(p+42);const name=decoder.decode(bytes.slice(p+46,p+46+nameLen));if(/\.(?:json|naiv4vibe|naiv4vibebundle)$/i.test(name)){if(u32(localOffset)!==0x04034b50)throw new Error('Vibe 压缩包中的文件头无法识别：'+name);const localName=u16(localOffset+26),localExtra=u16(localOffset+28),start=localOffset+30+localName+localExtra,packed=bytes.slice(start,start+compressed);let raw;if(method===0)raw=packed;else if(method===8&&typeof DecompressionStream!=='undefined'){const stream=new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));raw=new Uint8Array(await new Response(stream).arrayBuffer());}else throw new Error('当前浏览器不支持该 Vibe 压缩算法。');try{out.push(JSON.parse(decoder.decode(raw)));}catch{}}p+=46+nameLen+extraLen+commentLen;}return out;}
let migrationCandidate=null;
function walkChatu8(data, pathName='', out={artists:[],warnings:[]}, seen=new WeakSet()){
 if(!data||typeof data!=='object'||seen.has(data))return out;
 seen.add(data);
 const pushUnique=(arr,item,keyFn)=>{if(!arr.some(x=>keyFn(x)===keyFn(item)))arr.push(item);};
 const normName=(obj,fallback)=>String(obj?.name||obj?.title||obj?.label||obj?.id||fallback||'未命名').slice(0,160);
 if(Array.isArray(data)){for(let i=0;i<data.length;i++)walkChatu8(data[i],pathName+'['+i+']',out,seen);return out;}
 const entries=Object.entries(data);
 const textValue=(...keys)=>{for(const [k,v] of entries)if(keys.some(re=>re.test(k))&&typeof v==='string'&&v.trim())return v.trim();return '';};
 // 智绘姬/柏宝绘画师串：只提取明确的画师串正负向字段。
 if(data.presets&&typeof data.presets==='object'&&!Array.isArray(data.presets)){
  for(const [presetName,preset] of Object.entries(data.presets)){
   if(!preset||typeof preset!=='object')continue;
   const fixed=typeof preset.fixedPrompt==='string'?preset.fixedPrompt:'';
   const end=typeof preset.fixedPrompt_end==='string'?preset.fixedPrompt_end:'';
   const positive=fixed+end;
   const negative=typeof preset.negativePrompt==='string'?preset.negativePrompt:'';
   if(positive.trim())pushUnique(out.artists,{name:String(presetName||'未命名画师串'),positive,negative,sourcePath:(pathName?pathName+'.':'')+'presets.'+presetName,source:'st-chatu8'},x=>x.name+'|'+x.positive+'|'+x.negative);
  }
 }
 const name=normName(data,pathName.split(/[.[]/).filter(Boolean).pop());
 const pos=textValue(/^fixedPrompt$|画师串|画师|artist|positive.?prompt|正向提示词|正面提示词|promptPositive|artistPrompt|artistTags|artistString/i);
 const neg=textValue(/^negativePrompt$|negative.?prompt|负向提示词|负面提示词/i);
 if(pos)pushUnique(out.artists,{name,positive:pos,negative:neg,sourcePath:pathName},x=>x.name+'|'+x.positive);
 for(const [k,v] of entries){
  if(k==='presets'||/vibe|氛围转移|参考图组|参考组|vibeData|reference.?image|参考图|角色图|character.?image/i.test(k))continue;
  if(v&&typeof v==='object')walkChatu8(v,pathName?pathName+'.'+k:k,out,seen);
  else if(typeof v==='string'&&/画师串|artist.?string/i.test(k)&&v.trim())pushUnique(out.artists,{name,positive:v.trim(),negative:neg,sourcePath:pathName+'.'+k},x=>x.name+'|'+x.positive);
 }
 return out;
}
function renderMigrationPreview(candidate,source){
 // 智绘姬迁移仅保留画师串，Vibe 不参与扫描预览或导入。
 const existing=cfg().presets||[];
 const seen=new Set(existing.map(item=>String(item.name||'')+'\\u0000'+String(item.positive||'')));
 const artists=[];
 for(const item of Array.isArray(candidate.artists)?candidate.artists:[]){
  if(!item?.positive)continue;
  const key=String(item.name||'')+'\\u0000'+String(item.positive||'');
  if(seen.has(key))continue;
  seen.add(key);artists.push(item);
 }
 migrationCandidate={artists,prompts:[],warnings:Array.isArray(candidate.warnings)?candidate.warnings:[]};
 const host=$('#ql-migrate-preview');if(!host)return;
 host.textContent=artists.length?'检测到 '+artists.length+' 条尚未导入的画师串。':'没有新的画师串。';
 const button=$('#ql-migrate-import');
 button.disabled=!artists.length;
 button.textContent=artists.length?'导入 '+artists.length+' 条画师串':'没有可导入的新画师串';
}
async function scanChatu8Settings(){
 const found=[];
 const looksRelevant=(value,depth=0,seen=new WeakSet())=>{
  if(!value||typeof value!=='object'||depth>6||seen.has(value))return false;
  seen.add(value);
  
  if(value.presets&&typeof value.presets==='object'&&!Array.isArray(value.presets)&&Object.values(value.presets).some(p=>p&&typeof p==='object'&&('fixedPrompt' in p||'fixedPrompt_end' in p)))return true;
  for(const [k,v] of Object.entries(value)){
   if(/chatu8|智绘姬|zhihuiji|baibai|柏宝绘|bai.?bai.?image|artist.?preset/i.test(k)&&v&&typeof v==='object')return true;
   if(v&&typeof v==='object'&&looksRelevant(v,depth+1,seen))return true;
  }
  return false;
 };
 const add=(key,value)=>{if(value&&typeof value==='object')found.push({key,value});};
 // 扫描全部扩展设置，不再依赖智绘姬设置恰好位于顶层特定键名。
 for(const [key,value] of Object.entries(extension_settings||{})){
  if(key===EXT)continue;
  if(/chatu8|智绘姬|zhihuiji|baibai|柏宝绘|bai.?bai.?image|artist.?preset/i.test(key)||looksRelevant(value))add('extension_settings:'+key,value);
 }
 // 一些版本使用非标准 localStorage 键名，读取可解析的 JSON 后再按数据结构判断。
 try{
  for(let i=0;i<localStorage.length;i++){
   const key=localStorage.key(i);if(!key)continue;
   const raw=localStorage.getItem(key);if(!raw||raw.length>30*1024*1024)continue;
   try{const value=JSON.parse(raw);if(/chatu8|智绘姬|zhihuiji|baibai|柏宝绘|bai.?bai.?image|artist.?preset/i.test(key)||looksRelevant(value))add('localStorage:'+key,value);}catch{}
  }
 }catch(e){console.warn('[拾帧 Lite] 无法扫描 localStorage',e);}
 // 只读检查可枚举的 IndexedDB，兼容将 Vibe 资源存入数据库的版本。
 try{
  if(typeof indexedDB!=='undefined'&&typeof indexedDB.databases==='function'){
   const dbs=await indexedDB.databases();
   for(const info of dbs){
    if(!info?.name)continue;
    let db;
    try{
     db=await new Promise((resolve,reject)=>{const req=indexedDB.open(info.name);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||new Error('数据库打开失败'));req.onblocked=()=>reject(new Error('数据库正被占用'));});
     for(const storeName of [...db.objectStoreNames]){
      try{
       const values=await new Promise((resolve,reject)=>{const tx=db.transaction(storeName,'readonly'),req=tx.objectStore(storeName).getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error||new Error('读取失败'));});
       values.forEach((value,i)=>{if(looksRelevant(value))add('IndexedDB:'+info.name+'/'+storeName+'['+i+']',value);});
      }catch(e){console.warn('[拾帧 Lite] IndexedDB 只读扫描失败',info.name,storeName,e);}
     }
    }catch(e){console.warn('[拾帧 Lite] 无法读取 IndexedDB',info.name,e);}
    finally{try{db?.close();}catch{}}
   }
  }
 }catch(e){console.warn('[拾帧 Lite] IndexedDB 扫描不可用',e);}
 const merged={artists:[],prompts:[],vibes:[],warnings:[]},seenKeys=new Set();
 for(const item of found){if(seenKeys.has(item.key))continue;seenKeys.add(item.key);try{walkChatu8(item.value,item.key,merged);}catch(e){merged.warnings.push(item.key+'：读取失败');}}
 merged.prompts=[];
 renderMigrationPreview(merged);
 const host=$('#ql-migrate-preview');
 if(host)host.textContent+='\n扫描到 '+found.length+' 个可能相关的数据源；仅处理画师串。';
 if((migrationCandidate?.artists||[]).length)importChatu8Candidate();
 else if(host)host.textContent+='\n没有发现新的可迁移画师串。若扩展数据不在当前酒馆可访问范围内，请使用备用 JSON 导入。';
}
function safeMigrationStringify(value){try{return JSON.stringify(value);}catch{return '';}}
async function readMigrationFile(file){
 try{
  const text=await file.text();
  let data;
  try{data=JSON.parse(text);}catch{throw new Error('文件不是有效 JSON。请从智绘姬导出设置/预设文件后再选择。');}
  const candidate=walkChatu8(data,file.name);
  candidate.prompts=[];
  renderMigrationPreview(candidate);
 }catch(e){$('#ql-migrate-preview').textContent='读取失败：'+(e?.message||String(e));$('#ql-migrate-import').disabled=true;}
}
function importChatu8Candidate(){
 const candidate=migrationCandidate;if(!candidate)return;
 const s=cfg();let artists=0;
 for(const item of candidate.artists||[]){
  if(!item.positive)continue;
  if(s.presets.some(x=>x.name===item.name&&x.positive===item.positive))continue;
  s.presets.unshift({name:item.name,positive:item.positive,negative:item.negative||'',source:'st-chatu8',sourcePath:item.sourcePath,updatedAt:Date.now()});artists++;
 }
 s.presets=s.presets.slice(0,500);
 save();renderLibrary();
 status('画师串一键迁移完成：新增 '+artists+' 条。来源仅限可识别的智绘姬/柏宝绘设置；Vibe 未迁移。');
 $('#ql-migrate-import').disabled=true;
 $('#ql-migrate-import').textContent='已完成导入';
}


// ===== 放大图小互动（果冻）：范围（局部 / 抹开 / 全屏）× 选区（可选）× 交互（点击 / 拖动 / 摇晃） =====
// 弹簧动画只在触摸 / 拖动 / 摇晃时跑，松手停稳后自动结束；选区只在放大图打开期间保留。
const QL_JELLY_MW=48,QL_JELLY_MH=48;
function qlJellyCfg(){
 const c=cfg();
 if(typeof c.jellyOn!=='boolean'){
  const m=c.jellyMode;
  c.jellyOn=['squish','pull','both','wobble'].includes(m);
  c.jellyTap=m!=='pull';c.jellyDrag=m!=='squish';
 }
 if(typeof c.jellyTap!=='boolean')c.jellyTap=true;
 if(typeof c.jellyDrag!=='boolean')c.jellyDrag=true;
 if(typeof c.jellyShake!=='boolean')c.jellyShake=false;
 return {burst:c.jellyBurst===true,on:c.jellyOn,scope:['smudge','whole'].includes(c.jellyScope)?c.jellyScope:'local',tap:false,drag:c.jellyDrag,shake:c.jellyShake,amp:{soft:.35,mid:.5,bouncy:.65}[c.jellyStrength]||.5};
}
// 点一下连晃：两种模式——“摇晃”（随机方向推几下）/“按压反馈”（按压回弹，重复几次）。
function qlBurstCfg(){const c=cfg();return{mode:c.jellyBurstMode==='press'?'press':'wobble',n:Math.max(1,Math.min(10,Math.round(Number(c.jellyBurstN)||3))),decay:c.jellyBurstDecay!==false,power:Math.max(.2,Math.min(2,Number(c.jellyBurstPower)||1))};}
function qlBurst(img,pt){
 const b=qlBurstCfg();let i=0;
 const go=()=>{
  if(!img.isConnected)return;
  const fac=b.decay?(b.n>1?1-i/b.n*.82:1):1,k=b.power*fac;
  if(b.mode==='press')img._qlPress?.(k,pt);else img._qlKick?.(k*.55);
  if(++i<b.n)setTimeout(go,b.mode==='press'?420:230);
 };
 go();
}
function qlJellyReach(){const r=Number(cfg().jellyReach);return Number.isFinite(r)&&r>0?Math.max(.4,Math.min(2.2,r)):1;}
function qlJellyBrush(){const b=Number(cfg().jellyBrush);return Number.isFinite(b)&&b>0?Math.max(.02,Math.min(.2,b)):.075;}
function qlJellyState(img){
 if(!img._qlJ)img._qlJ={mask:new Float32Array(QL_JELLY_MW*QL_JELLY_MH),has:false,selecting:false};
 return img._qlJ;
}
function qlJellyClearSelection(img){
 if(!img)return;const S=qlJellyState(img);S.mask.fill(0);S.has=false;S.selecting=false;
}
async function qlJellyEnableMotion(setMsg){
 const say=t=>{try{setMsg&&setMsg(t);}catch{}};
 if(typeof DeviceMotionEvent==='undefined'){say('此浏览器不支持摇晃感应');return false;}
 if(typeof DeviceMotionEvent.requestPermission==='function'){
  try{const r=await DeviceMotionEvent.requestPermission();if(r!=='granted'){say('没有拿到动作传感器权限');return false;}}
  catch{say('请求动作传感器权限失败');return false;}
 }
 let got=false;const h=()=>{got=true;};window.addEventListener('devicemotion',h);
 setTimeout(()=>{window.removeEventListener('devicemotion',h);say(got?'摇晃已就绪：晃一晃手机试试':'没收到传感器数据：请确认是用 http://127.0.0.1 或 https 打开的酒馆，并且系统没有关闭动作传感器');},1500);
 return true;
}
function qlAttachJelly(img){
 if(!img)return;
 const S=qlJellyState(img),conf=qlJellyCfg(),amp=conf.amp,scope=conf.scope;
 img._qlJellyAbort?.abort();img._qlJellyAbort=null;
 img.style.transform='';img.style.touchAction='';img.style.willChange='';
 if(!conf.on){S.selecting=false;return;}
 if(scope==='whole'&&!S.has&&!conf.shake&&!S.selecting)return qlAttachJellyWhole(img,conf);
 let probeOk=false;
 try{const pc=document.createElement('canvas');probeOk=!!(pc.getContext('webgl')||pc.getContext('experimental-webgl'));}catch{}
 if(!probeOk)return qlAttachJellyWhole(img,conf);
 const ac=new AbortController();img._qlJellyAbort=ac;const sig={signal:ac.signal};
 const wantPointer=conf.tap||conf.drag||conf.burst||S.selecting;
 if(wantPointer){img.draggable=false;img.style.touchAction='none';img.style.webkitUserDrag='none';}
 const MW=QL_JELLY_MW,MH=QL_JELLY_MH;
 let canvas=null,selCv=null,gl=null,prog=null,posBuf=null,idxCount=0,tex=null,texSrc='',cols=0,rows=0,pos=null,locPos=0,boxW=0,boxH=0,failed=false;
 let raf=0,press=null,cx=0,cy=0,lx=0,ly=0,ofx=null,ofy=null,ovx=null,ovy=null,mv=null,shw=null,shown=false;
 const dep={x:0,v:0,t:0,k:.3,d:.6},ox={x:0,v:0,t:0,k:.3,d:.7},oy={x:0,v:0,t:0,k:.3,d:.7};
 const aff={x:[0,0,1,1,0],v:[0,0,0,0,0],t:[0,0,1,1,0]};
 const shk={x:0,y:0,vx:0,vy:0};
 const destroy=()=>{cancelAnimationFrame(raf);raf=0;try{canvas?.remove();}catch{}try{selCv?.remove();}catch{}canvas=null;selCv=null;gl=null;};
 ac.signal.addEventListener('abort',destroy);
 const box=()=>{
  const r=img.getBoundingClientRect(),cs=getComputedStyle(img);
  const f=n=>parseFloat(cs[n])||0;
  const l=f('paddingLeft')+f('borderLeftWidth'),t=f('paddingTop')+f('borderTopWidth'),rr=f('paddingRight')+f('borderRightWidth'),b=f('paddingBottom')+f('borderBottomWidth');
  return {left:l,top:t,w:Math.max(10,r.width-l-rr),h:Math.max(10,r.height-t-b)};
 };
 const compile=(type,src)=>{const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error('shader');return sh;};
 // 选区采样（双线性），返回 0~1
 const maskAt=(u,v)=>{
  const gx=Math.max(0,Math.min(MW-1,u*(MW-1))),gy=Math.max(0,Math.min(MH-1,v*(MH-1)));
  const x0=Math.floor(gx),y0=Math.floor(gy),x1=Math.min(MW-1,x0+1),y1=Math.min(MH-1,y0+1),fx=gx-x0,fy=gy-y0,m=S.mask;
  return (m[y0*MW+x0]*(1-fx)+m[y0*MW+x1]*fx)*(1-fy)+(m[y1*MW+x0]*(1-fx)+m[y1*MW+x1]*fx)*fy;
 };
 const rebuildWeights=()=>{
  if(!mv)return;
  for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
   const k=j*(cols+1)+i,u=i/cols,v=j/rows;
   mv[k]=S.has?maskAt(u,v):1;
   shw[k]=S.has?mv[k]:Math.pow(Math.sin(Math.PI*u),.6)*Math.pow(Math.sin(Math.PI*v),.6);
  }
 };
 // 选区显示层：低分辨率画布放大，边缘自带柔化
 const accentRgb=()=>[255,64,129]; // 选区固定用醒目的玫红，不随主题变化
 const paintSel=()=>{
  if(!selCv)return;
  const x=selCv.getContext('2d'),id=x.createImageData(MW,MH),[r,g,b]=accentRgb();
  for(let k=0;k<MW*MH;k++){id.data[k*4]=r;id.data[k*4+1]=g;id.data[k*4+2]=b;id.data[k*4+3]=Math.round(Math.min(1,S.mask[k])*175);}
  x.putImageData(id,0,0);
 };
 const placeOverlays=bx=>{
  const l=(img.offsetLeft+bx.left)+'px',t=(img.offsetTop+bx.top)+'px',w=bx.w+'px',h=bx.h+'px';
  for(const c of [canvas,selCv]){if(!c)continue;c.style.left=l;c.style.top=t;c.style.width=w;c.style.height=h;}
 };
 const ensure=()=>{
  if(failed)return false;
  try{
   const bx=box();
   if(!canvas){
    const host=img.offsetParent||img.parentElement;if(!host)throw new Error('no host');
    canvas=document.createElement('canvas');canvas.className='ql-jelly-canvas';canvas.style.cssText='position:absolute;pointer-events:none;display:none;z-index:2;';
    host.appendChild(canvas);
    selCv=document.createElement('canvas');selCv.className='ql-jelly-sel';selCv.width=MW;selCv.height=MH;selCv.style.cssText='position:absolute;pointer-events:none;z-index:3;display:none;';
    host.appendChild(selCv);
    gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:true})||canvas.getContext('experimental-webgl');
    if(!gl)throw new Error('no gl');
    prog=gl.createProgram();
    gl.attachShader(prog,compile(gl.VERTEX_SHADER,'attribute vec2 aPos;attribute vec2 aUv;uniform vec2 uSize;varying vec2 vUv;void main(){vUv=aUv;gl_Position=vec4(aPos.x/uSize.x*2.0-1.0,1.0-aPos.y/uSize.y*2.0,0.0,1.0);}'));
    gl.attachShader(prog,compile(gl.FRAGMENT_SHADER,'precision mediump float;uniform sampler2D uTex;varying vec2 vUv;void main(){gl_FragColor=texture2D(uTex,vUv);}'));
    gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw new Error('link');
    gl.useProgram(prog);
    tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    posBuf=gl.createBuffer();
    locPos=gl.getAttribLocation(prog,'aPos');
   }
   const dpr=Math.min(2,window.devicePixelRatio||1);
   if(Math.abs(bx.w-boxW)>.5||Math.abs(bx.h-boxH)>.5||!pos){
    boxW=bx.w;boxH=bx.h;canvas.width=Math.round(bx.w*dpr);canvas.height=Math.round(bx.h*dpr);
    cols=32;rows=Math.max(16,Math.min(56,Math.round(cols*bx.h/bx.w)));
    const n=(cols+1)*(rows+1);pos=new Float32Array(n*2);const uvs=new Float32Array(n*2);
    ofx=new Float32Array(n);ofy=new Float32Array(n);ovx=new Float32Array(n);ovy=new Float32Array(n);mv=new Float32Array(n);shw=new Float32Array(n);
    const idx=[];
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){const k=j*(cols+1)+i;uvs[k*2]=i/cols;uvs[k*2+1]=j/rows;}
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){const a=j*(cols+1)+i,b=a+1,c=a+cols+1,d=c+1;idx.push(a,b,c,b,d,c);}
    idxCount=idx.length;
    const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx),gl.STATIC_DRAW);
    const ub=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,ub);gl.bufferData(gl.ARRAY_BUFFER,uvs,gl.STATIC_DRAW);
    const locUv=gl.getAttribLocation(prog,'aUv');gl.enableVertexAttribArray(locUv);gl.vertexAttribPointer(locUv,2,gl.FLOAT,false,0,0);
    gl.viewport(0,0,canvas.width,canvas.height);
    rebuildWeights();paintSel();
   }
   placeOverlays(bx);
   if(texSrc!==(img.currentSrc||img.src)){
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
    texSrc=img.currentSrc||img.src;
   }
   return true;
  }catch(e){failed=true;destroy();console.warn('[拾帧] 局部果冻不可用，改用整图弹动',e);return false;}
 };
 const draw=()=>{
  const m=Math.min(boxW,boxH),R=.17*m*qlJellyReach(),R2=.22*m*qlJellyReach(),RR=R*R,RR2=R2*R2,shAmp=.05*m*amp;
  const useLocal=scope!=='whole',useAff=scope==='whole';
  const [tx,ty,sx,sy,rot]=aff.x,cr=Math.cos(rot*Math.PI/180),sr=Math.sin(rot*Math.PI/180),mx0=boxW/2,my0=boxH/2;
  const shOn=Math.abs(shk.x)>.0005||Math.abs(shk.y)>.0005;
  for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
   const k=j*(cols+1)+i,px=i/cols*boxW,py=j/rows*boxH,m1=mv[k];
   let x=px,y=py;
   if(useLocal){
    const dx=px-cx,dy=py-cy,d2=dx*dx+dy*dy;
    const w=Math.exp(-d2/RR)*m1,w2=Math.exp(-d2/RR2)*m1;
    const f=1-dep.x*w;
    x=cx+dx*f+ox.x*w2+ofx[k];y=cy+dy*f+oy.x*w2+ofy[k];
   }
   if(useAff){
    const dxc=px-mx0,dyc=py-my0;
    const X=mx0+tx+(dxc*cr-dyc*sr)*sx,Y=my0+ty+(dxc*sr+dyc*cr)*sy;
    x=px+(X-px)*m1;y=py+(Y-py)*m1;
   }
   if(shOn){const w=shw[k];x+=shk.x*shAmp*w*(1+.6*(py/boxH-.5));y+=shk.y*shAmp*w*(1+.4*(px/boxW-.5));}
   pos[k*2]=Math.max(0,Math.min(boxW,x));pos[k*2+1]=Math.max(0,Math.min(boxH,y));
  }
  gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindBuffer(gl.ARRAY_BUFFER,posBuf);gl.bufferData(gl.ARRAY_BUFFER,pos,gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(locPos);gl.vertexAttribPointer(locPos,2,gl.FLOAT,false,0,0);
  gl.uniform2f(gl.getUniformLocation(prog,'uSize'),boxW,boxH);
  gl.drawElements(gl.TRIANGLES,idxCount,gl.UNSIGNED_SHORT,0);
 };
 const step=s=>{s.v+=(s.t-s.x)*s.k;s.v*=s.d;s.x+=s.v;return Math.abs(s.v)>.002||Math.abs(s.t-s.x)>.002;};
 const resetAll=()=>{
  dep.x=dep.v=ox.x=ox.v=oy.x=oy.v=0;aff.x=[0,0,1,1,0];aff.v=[0,0,0,0,0];aff.t=[0,0,1,1,0];shk.x=shk.y=shk.vx=shk.vy=0;
  if(ofx){ofx.fill(0);ofy.fill(0);ovx.fill(0);ovy.fill(0);}
 };
 const K=.16,D=.80;
 const tick=()=>{
  if(!canvas||!gl){raf=0;return;}
  let live=false;
  live=step(dep)||live;live=step(ox)||live;live=step(oy)||live;
  for(let i=0;i<5;i++){
   if(press&&!press.paint&&i<4&&scope==='whole'){aff.x[i]=aff.t[i];aff.v[i]=0;}
   else{aff.v[i]+=(aff.t[i]-aff.x[i])*K;aff.v[i]*=D;aff.x[i]+=aff.v[i];}
   if(Math.abs(aff.v[i])>.002||Math.abs(aff.t[i]-aff.x[i])>.002)live=true;
  }
  shk.vx+=-shk.x*.1;shk.vx*=.9;shk.x+=shk.vx;shk.vy+=-shk.y*.1;shk.vy*=.9;shk.y+=shk.vy;
  if(Math.abs(shk.x)>.002||Math.abs(shk.vx)>.002||Math.abs(shk.y)>.002||Math.abs(shk.vy)>.002)live=true;
  if(ofx){for(let k=0;k<ofx.length;k++){if(!press||!press.smudging){ovx[k]+=(0-ofx[k])*.12;ovy[k]+=(0-ofy[k])*.12;ovx[k]*=.8;ovy[k]*=.8;ofx[k]+=ovx[k];ofy[k]+=ovy[k];}if(Math.abs(ofx[k])>.02||Math.abs(ofy[k])>.02||Math.abs(ovx[k])>.01||Math.abs(ovy[k])>.01)live=true;}}
  draw();
  if(live||(press&&!press.paint))raf=requestAnimationFrame(tick);
  else{raf=0;canvas.style.display='none';shown=false;resetAll();}
 };
 const show=()=>{if(canvas&&!shown){canvas.style.display='block';shown=true;}};
 const kick=()=>{if(!raf)raf=requestAnimationFrame(tick);};
 const local=e=>{const r=img.getBoundingClientRect(),bx=box();return [Math.max(0,Math.min(boxW,e.clientX-r.left-bx.left)),Math.max(0,Math.min(boxH,e.clientY-r.top-bx.top))];};
 // 涂选区：自由手绘，高斯笔刷取最大值，边缘柔和
 const paintAt=(x,y)=>{
  const erase=S.tool==='erase',u=x/boxW,v=y/boxH,rad=qlJellyBrush()*Math.min(boxW,boxH),rr=rad*rad*1.3;
  for(let j=0;j<MH;j++){const dy=(j/(MH-1)-v)*boxH;if(Math.abs(dy)>rad*2.2)continue;
   for(let i=0;i<MW;i++){const dx=(i/(MW-1)-u)*boxW;if(Math.abs(dx)>rad*2.2)continue;
    const w=Math.exp(-(dx*dx+dy*dy)/rr);{const q=j*MW+i;if(erase)S.mask[q]=Math.max(0,S.mask[q]-w*1.3);else if(w>S.mask[q])S.mask[q]=Math.min(1,w*1.15);}}}
  if(erase){let any=false;for(let q=0;q<S.mask.length;q++){if(S.mask[q]<.04)S.mask[q]=0;else any=true;}S.has=any;}else S.has=true;
  paintSel();rebuildWeights();
 };
 img.addEventListener('pointerdown',e=>{
  if(e.pointerType==='mouse'&&e.button!==0)return;
  if(!S.selecting&&!conf.tap&&!conf.drag&&!conf.burst)return;
  if(!ensure()){if(failed)qlAttachJellyWhole(img,conf);return;}
  const [px,py]=local(e);
  try{img.setPointerCapture(e.pointerId);}catch{}
  e.preventDefault();
  if(S.selecting){
   press={id:e.pointerId,paint:true};selCv.style.display='block';paintAt(px,py);return;
  }
  cx=px;cy=py;lx=px;ly=py;
  press={id:e.pointerId,x:e.clientX,y:e.clientY,t:Date.now(),moved:false,smudging:false};
  show();
  Object.assign(dep,{k:.3,d:.6});Object.assign(ox,{k:.3,d:.7});Object.assign(oy,{k:.3,d:.7});
  ox.t=ox.x=0;oy.t=oy.x=0;ox.v=oy.v=0;
  if(scope!=='whole'&&conf.tap)dep.t=Math.min(.5,.3*amp);
  kick();
 },sig);
 img.addEventListener('pointermove',e=>{
  if(!press||e.pointerId!==press.id||!canvas)return;
  if(press.paint){const [px,py]=local(e);paintAt(px,py);return;}
  const dx=e.clientX-press.x,dy=e.clientY-press.y;
  if(!press.moved&&Math.hypot(dx,dy)<6)return;
  press.moved=true;press.dx=dx;
  if(!conf.drag)return;
  if(scope==='whole'){
   const damp=v=>Math.sign(v)*Math.pow(Math.abs(v),.82)*.55;
   const w=boxW,h=boxH,ax=Math.abs(dx)/w,ay=Math.abs(dy)/h;
   const stX=Math.min(.38,ax*.9*amp),stY=Math.min(.38,ay*.9*amp);
   aff.t[0]=damp(dx);aff.t[1]=damp(dy);aff.t[2]=(1+stX)*(1-stY*.45);aff.t[3]=(1+stY)*(1-stX*.45);aff.t[4]=Math.max(-6,Math.min(6,dx/w*5*amp));
   kick();return;
  }
  dep.t=0;
  if(scope==='smudge'){
   // 抹开：手指划过的地方（笔刷半径内）的像素被带着走，松手后各点自己弹回原位。
   const [nx,ny]=local(e);
   const mx=nx-lx,my=ny-ly;lx=nx;ly=ny;cx=nx;cy=ny;press.smudging=true;
   const Rb=.12*Math.min(boxW,boxH),RRb=Rb*Rb,lim=.12*Math.min(boxW,boxH)*amp;
   for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
    const k=j*(cols+1)+i,ddx=i/cols*boxW-nx,ddy=j/rows*boxH-ny,w=Math.exp(-(ddx*ddx+ddy*ddy)/RRb)*mv[k];
    if(w<.02)continue;
    ofx[k]=Math.max(-lim,Math.min(lim,ofx[k]+mx*w*.9));ofy[k]=Math.max(-lim,Math.min(lim,ofy[k]+my*w*.9));ovx[k]=0;ovy[k]=0;
   }
   kick();return;
  }
  const damp=v=>Math.sign(v)*Math.pow(Math.abs(v),.8)*.7*amp;
  ox.t=damp(dx);oy.t=damp(dy);kick();
 },sig);
 const end=e=>{
  if(!press||(e&&e.pointerId!==press.id))return;
  const p=press;press=null;p.smudging=false;try{img.releasePointerCapture(p.id);}catch{}
  if(p.paint){return;}
  Object.assign(dep,{k:.15,d:.78});Object.assign(ox,{k:.13,d:.8});Object.assign(oy,{k:.13,d:.8});
  dep.t=0;ox.t=0;oy.t=0;
  if(scope==='whole'){
   const quick=Date.now()-p.t<450&&!p.moved;
   if(quick&&conf.tap){aff.x[2]=1+.11*amp;aff.x[3]=1-.14*amp;aff.v[2]=0;aff.v[3]=0;}
   else if(p.moved&&conf.drag){aff.v[2]-=(aff.x[2]-1)*.35;aff.v[3]-=(aff.x[3]-1)*.35;}
   aff.t=[0,0,1,1,0];
  }
  kick();
  if(conf.burst&&!S.selecting&&!p.moved&&Date.now()-p.t<450)qlBurst(img,[cx,cy]);
 };
 img.addEventListener('pointerup',end,sig);img.addEventListener('pointercancel',end,sig);
 img.addEventListener('contextmenu',e=>{if(press)e.preventDefault();},sig);
 if(S.selecting&&ensure()){selCv.style.display='block';paintSel();}
 img._qlPress=(k,pt)=>{if(S.selecting||press)return;if(!ensure())return;show();k=Math.max(.15,Number(k)||1);
  if(scope==='whole'){aff.x[2]=1+.11*amp*k;aff.x[3]=1-.14*amp*k;aff.v[2]=0;aff.v[3]=0;aff.t=[0,0,1,1,0];kick();return;}
  if(pt){cx=pt[0];cy=pt[1];}else if(!cx&&!cy){cx=boxW/2;cy=boxH/2;}
  Object.assign(dep,{k:.3,d:.6});Object.assign(ox,{k:.3,d:.7});Object.assign(oy,{k:.3,d:.7});ox.t=ox.x=0;oy.t=oy.x=0;ox.v=oy.v=0;
  dep.t=Math.min(.6,.7*amp*k);kick();
  setTimeout(()=>{Object.assign(dep,{k:.15,d:.78});dep.t=0;kick();},200);};
 img._qlKick=(k)=>{if(S.selecting||press)return;if(!ensure())return;show();const s=Math.max(.15,Number(k)||1)*(amp/.5),r=()=>(Math.random()<.5?-1:1)*(.55+Math.random()*.45);shk.vx+=Math.max(-1.2,Math.min(1.2,r()*.5*s));shk.vy+=Math.max(-1.2,Math.min(1.2,r()*.5*s));shk.x=Math.max(-1.6,Math.min(1.6,shk.x));shk.y=Math.max(-1.6,Math.min(1.6,shk.y));kick();};
 // 摇晃手机：加速度推着选区（没选区时是整张图、边缘不动）晃，停了弹簧自己回来。
 if(conf.shake&&!S.selecting){
  let gx=0,gy=0,primed=false;
  window.addEventListener('devicemotion',e=>{
   if(press)return;
   let ax=0,ay=0;const a=e.acceleration;
   if(a&&(a.x!=null||a.y!=null)){ax=a.x||0;ay=a.y||0;}
   else{const g=e.accelerationIncludingGravity||{};const vx=g.x||0,vy=g.y||0;if(!primed){gx=vx;gy=vy;primed=true;}gx=gx*.9+vx*.1;gy=gy*.9+vy*.1;ax=vx-gx;ay=vy-gy;}
   if(Math.abs(ax)+Math.abs(ay)<1.2)return;
   if(!ensure())return;
   show();
   shk.vx+=Math.max(-1.2,Math.min(1.2,-ax*.025*amp));shk.vy+=Math.max(-1.2,Math.min(1.2,ay*.025*amp));
   shk.x=Math.max(-1.6,Math.min(1.6,shk.x));shk.y=Math.max(-1.6,Math.min(1.6,shk.y));
   kick();
  },sig);
 }
}
function qlAttachJellyWhole(img,conf){
 if(!img)return;
 conf=conf||qlJellyCfg();const amp=conf.amp;
 // 每次打开都按当前设置重新决定是否启用；上一次绑的监听用 AbortController 统一撤掉。
 img._qlJellyAbort?.abort();img._qlJellyAbort=null;
 img.style.transform='';img.style.touchAction='';img.style.transformOrigin='';
 if(!conf.on||(!conf.tap&&!conf.drag&&!conf.burst))return;
 const ac=new AbortController();img._qlJellyAbort=ac;const sig={signal:ac.signal};
 img.draggable=false;img.style.touchAction='none';img.style.willChange='transform';img.style.webkitUserDrag='none';
 // 状态：x=[tx,ty,sx,sy,rot]，v=速度，t=目标
 const st={x:[0,0,1,1,0],v:[0,0,0,0,0],t:[0,0,1,1,0]};
 let raf=0,drag=null;
 const K=.16,D=.80;
 const apply=()=>{img.style.transform='translate('+st.x[0].toFixed(2)+'px,'+st.x[1].toFixed(2)+'px) rotate('+st.x[4].toFixed(3)+'deg) scale('+st.x[2].toFixed(4)+','+st.x[3].toFixed(4)+')';};
 const tick=()=>{
  let moving=false;
  for(let i=0;i<5;i++){
   if(drag&&i<4){st.x[i]=st.t[i];st.v[i]=0;}
   else{st.v[i]+=(st.t[i]-st.x[i])*K;st.v[i]*=D;st.x[i]+=st.v[i];}
   if(Math.abs(st.v[i])>.0008||Math.abs(st.t[i]-st.x[i])>.0008)moving=true;
  }
  apply();
  if(moving||drag)raf=requestAnimationFrame(tick);
  else{raf=0;st.x=[0,0,1,1,0];st.v=[0,0,0,0,0];img.style.transform='';}
 };
 const kick=()=>{if(!raf)raf=requestAnimationFrame(tick);};
 const rest=()=>{st.t=[0,0,1,1,0];};
 const squish=()=>{st.x[2]=1+.11*amp;st.x[3]=1-.14*amp;st.v[2]=0;st.v[3]=0;rest();kick();};
 img._qlPress=(k)=>{if(drag)return;k=Math.max(.15,Number(k)||1);st.x[2]=1+.11*amp*k;st.x[3]=1-.14*amp*k;st.v[2]=0;st.v[3]=0;rest();kick();};
 img._qlKick=(k)=>{if(drag)return;const s=Math.max(.15,Number(k)||1)*(amp/.5),sg=Math.random()<.5?-1:1;st.v[4]+=sg*2.4*s;st.v[2]+=sg*.03*s;st.v[3]-=sg*.04*s;st.v[0]+=-sg*1.6*s;rest();kick();};
 img.addEventListener('pointerdown',e=>{
  if(e.pointerType==='mouse'&&e.button!==0)return;
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,t:Date.now(),moved:false};
  try{img.setPointerCapture(e.pointerId);}catch{}
  e.preventDefault();
 },sig);
 img.addEventListener('pointermove',e=>{
  if(!drag||e.pointerId!==drag.id)return;
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(!drag.moved&&Math.hypot(dx,dy)<6)return;
  drag.moved=true;
  if(!conf.drag)return;
  const w=img.clientWidth||300,h=img.clientHeight||300;
  // 沿拖动方向拉伸、垂直方向收窄，图片中心跟着手指走一小段（橡皮筋式阻尼）。
  const damp=v=>Math.sign(v)*Math.pow(Math.abs(v),.82)*.55;
  const ax=Math.abs(dx)/w,ay=Math.abs(dy)/h;
  const stretchX=Math.min(.38,ax*.9*amp),stretchY=Math.min(.38,ay*.9*amp);
  st.t[0]=damp(dx);st.t[1]=damp(dy);
  st.t[2]=(1+stretchX)*(1-stretchY*.45);st.t[3]=(1+stretchY)*(1-stretchX*.45);
  st.t[4]=Math.max(-6,Math.min(6,dx/w*5*amp));
  kick();
 },sig);
 const end=e=>{
  if(!drag||(e&&e.pointerId!==drag.id))return;
  const d=drag;drag=null;try{img.releasePointerCapture(d.id);}catch{}
  const quick=Date.now()-d.t<450&&!d.moved;
  if(quick&&conf.burst){qlBurst(img);rest();return;}
  if(quick&&conf.tap){squish();return;}
  if(d.moved&&conf.drag){
   // 松手：保留当前拉伸状态，并给一点反向速度，弹簧会带来 Q 弹的过冲。
   st.v[2]-=(st.x[2]-1)*.35;st.v[3]-=(st.x[3]-1)*.35;rest();kick();return;
  }
  rest();kick();
 };
 img.addEventListener('pointerup',end,sig);img.addEventListener('pointercancel',end,sig);
 img.addEventListener('contextmenu',e=>{if(drag)e.preventDefault();},sig);
}
function openViewfinderImage(url){
 if(!url)return;
 let overlay=document.querySelector('.ql-viewfinder-lightbox');
 if(!overlay){
  overlay=document.createElement('dialog');overlay.className='ql-viewfinder-lightbox';overlay.setAttribute('aria-label','放大查看图片');
  overlay.innerHTML='<div class="ql-album-paper is-flip"><div class="ql-album-single-page"><button type="button" class="ql-viewfinder-lightbox-close" aria-label="关闭图片" title="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button><div class="ql-album-single-photo"><img alt="放大查看的生成图片"></div></div></div>';
  {
   // 放大图下方的果冻面板：范围 / 选区 / 交互，不用回设置页。
   const bar=document.createElement('div');bar.className='ql-jelly-bar';bar.setAttribute('role','group');bar.setAttribute('aria-label','果冻互动');
   bar.innerHTML='<div class="ql-jb-head"><button type="button" data-jb="power"></button><button type="button" data-jb="more">设置 ▴</button><button type="button" data-jb-tool="add" aria-label="增加选区（画笔）" title="增加选区" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z"/><path d="M14 7l3 3"/></svg></button><button type="button" data-jb-tool="erase" aria-label="擦除选区（橡皮）" title="擦除选区" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 20h12"/><path d="M5 15l8-8a2 2 0 0 1 3 0l3 3a2 2 0 0 1 0 3l-6 6H9z"/><path d="M9 11l6 6"/></svg></button><button type="button" data-jb="clr" aria-label="清除全部选区" title="清除全部选区" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg></button><button type="button" data-jb="done" aria-label="完成选区" title="完成" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg></button><label class="ql-jb-brush" hidden title="画笔粗细"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/></svg><input type="range" min="2" max="20" step="1" data-jb-brush aria-label="画笔粗细"></label></div>'
    +'<div class="ql-jb-panel" hidden><div class="ql-jb-row"><b>范围</b><button type="button" data-jb-scope="local">局部</button><button type="button" data-jb-scope="smudge">抹开</button><button type="button" data-jb-scope="whole">全屏</button></div>'
    +'<div class="ql-jb-row"><b>选区</b><button type="button" data-jb="sel">✎ 涂选区</button><button type="button" data-jb="clr2">清除</button><em class="ql-jb-hint"></em></div>'
    +'<div class="ql-jb-row"><b>交互</b><button type="button" data-jb-in="drag">拖动</button><button type="button" data-jb-in="shake">摇晃</button><button type="button" data-jb-in="burst" title="点一下图，自己连晃几下">点一下连晃</button>'
    +'<span class="ql-jb-dd"><button type="button" class="ql-jb-dd-btn" data-jb-dd aria-haspopup="listbox" aria-expanded="false"><span data-jb-dd-label>Q弹</span> ▾</button><span class="ql-jb-dd-list" role="listbox" hidden><button type="button" role="option" data-jb-strength="soft">软糯</button><button type="button" role="option" data-jb-strength="mid">Q弹</button><button type="button" role="option" data-jb-strength="bouncy">DUANG</button></span></span></div>'
    +'<div class="ql-jb-row"><b>反馈</b><span class="ql-jb-brush ql-jb-reach"><small>小</small><input type="range" min="40" max="220" step="5" data-jb-reach aria-label="反馈范围"><small>大</small></span><em class="ql-jb-hint">手指按下去影响多大一块</em></div>'
    +'<div class="ql-jb-msg" role="status"></div></div>';
   const $b=sel=>bar.querySelector(sel);
   const setMsg=t=>{$b('.ql-jb-msg').textContent=t||'';};
   const paintBar=()=>{
    const c=qlJellyCfg(),img=overlay.querySelector('img'),S=img?qlJellyState(img):{has:false,selecting:false};
    $b('[data-jb=power]').textContent=c.on?'果冻：开':'果冻：关';$b('[data-jb=power]').classList.toggle('is-active',c.on);
    bar.classList.toggle('is-off',!c.on);bar.classList.toggle('is-selecting',!!S.selecting);
    bar.querySelectorAll('[data-jb-scope]').forEach(b=>b.classList.toggle('is-active',b.dataset.jbScope===c.scope));
    const ins={tap:c.tap,drag:c.drag,shake:c.shake,burst:c.burst};const stv=['soft','bouncy'].includes(cfg().jellyStrength)?cfg().jellyStrength:'mid';bar.querySelectorAll('[data-jb-strength]').forEach(b=>b.classList.toggle('is-active',b.dataset.jbStrength===stv));{const lab=$b('[data-jb-dd-label]');if(lab)lab.textContent={soft:'软糯',mid:'Q弹',bouncy:'DUANG'}[stv];}bar.querySelectorAll('[data-jb-in]').forEach(b=>b.classList.toggle('is-active',!!ins[b.dataset.jbIn]));
    {const ri=$b('[data-jb-reach]');if(ri&&document.activeElement!==ri)ri.value=Math.round(qlJellyReach()*100);}
    $b('[data-jb=sel]').classList.toggle('is-active',!!S.selecting);
    $b('.ql-jb-hint').textContent=S.has?'已选区（只有选中的地方会动）':'未选区（整张图都会动）';
    $b('.ql-jb-brush').hidden=!S.selecting;bar.querySelectorAll('[data-jb-tool]').forEach(t=>{t.hidden=!S.selecting;t.classList.toggle('is-active',(S.tool||'add')===t.dataset.jbTool);});$b('[data-jb=power]').hidden=!!S.selecting;{const bi=$b('[data-jb-brush]');if(bi&&document.activeElement!==bi)bi.value=String(Math.round(qlJellyBrush()*100));}
    $b('[data-jb=done]').hidden=!S.selecting;$b('[data-jb=clr]').hidden=!S.selecting;$b('[data-jb=more]').hidden=!!S.selecting;
    if(S.selecting)$b('.ql-jb-panel').hidden=true;
    $b('[data-jb=more]').textContent=$b('.ql-jb-panel').hidden?'设置 ▴':'收起 ▾';
    overlay._qlPaintComicBar?.();
   };
   const syncSettings=()=>{
    const c=qlJellyCfg(),set=(id,fn)=>{const el=document.querySelector(id);if(el)fn(el);};
    set('#ql-jelly-on',el=>{el.value=c.on?'on':'off';});set('#ql-jelly-scope',el=>{el.value=c.scope;});
    set('#ql-jelly-strength',el=>{el.value=['soft','bouncy'].includes(cfg().jellyStrength)?cfg().jellyStrength:'mid';});set('#ql-jelly-drag',el=>{el.checked=c.drag;});set('#ql-jelly-shake',el=>{el.checked=c.shake;});
   };
   const rebind=()=>{qlAttachJelly(overlay.querySelector('img'));paintBar();syncSettings();};
   bar.addEventListener('input',e=>{
    const rr=e.target.closest('[data-jb-reach]');
    if(rr){e.stopPropagation();cfg().jellyReach=Number(rr.value)/100;save();
     const img=overlay.querySelector('img'),host=img&&(img.offsetParent||img.parentElement);if(!host)return;
     let ring=host.querySelector('.ql-jb-ring');if(!ring){ring=document.createElement('div');ring.className='ql-jb-ring';host.appendChild(ring);}
     const d=2*.19*qlJellyReach()*Math.min(img.clientWidth,img.clientHeight);
     ring.style.cssText='position:absolute;pointer-events:none;z-index:4;border-radius:50%;border:2px dashed #ff4081;background:rgba(255,64,129,.18);width:'+d+'px;height:'+d+'px;left:'+(img.offsetLeft+img.clientWidth/2-d/2)+'px;top:'+(img.offsetTop+img.clientHeight/2-d/2)+'px';
     clearTimeout(ring._t);ring._t=setTimeout(()=>ring.remove(),800);return;}
    const bi=e.target.closest('[data-jb-brush]');if(!bi)return;e.stopPropagation();
    cfg().jellyBrush=Number(bi.value)/100;save();
    // 临时画一个圈让你看到当前粗细
    const img=overlay.querySelector('img'),host=img.offsetParent||img.parentElement;if(!host)return;
    let ring=host.querySelector('.ql-jb-ring');if(!ring){ring=document.createElement('div');ring.className='ql-jb-ring';host.appendChild(ring);}
    const d=2.2*qlJellyBrush()*Math.min(img.clientWidth,img.clientHeight);
    ring.style.cssText='position:absolute;pointer-events:none;z-index:4;border-radius:50%;border:2px solid #ff4081;background:rgba(255,64,129,.25);width:'+d+'px;height:'+d+'px;left:'+(img.offsetLeft+img.clientWidth/2-d/2)+'px;top:'+(img.offsetTop+img.clientHeight/2-d/2)+'px';
    clearTimeout(ring._t);ring._t=setTimeout(()=>ring.remove(),800);
   });
   bar.addEventListener('click',async e=>{
    const b=e.target.closest('button');if(!b)return;e.preventDefault();e.stopPropagation();
    const c=cfg(),img=overlay.querySelector('img'),S=qlJellyState(img),d=b.dataset;
    if(d.jb==='power'){qlJellyCfg();c.jellyOn=!c.jellyOn;if(!c.jellyOn)S.selecting=false;save();rebind();return;}
    if(d.jb==='more'){const p=$b('.ql-jb-panel');p.hidden=!p.hidden;paintBar();return;}
    if(d.jb==='sel'){qlJellyCfg();if(!c.jellyOn){c.jellyOn=true;save();}S.selecting=true;S.tool='add';rebind();return;}
    if(d.jbTool){S.tool=d.jbTool;paintBar();return;}
    if(d.jb==='done'){S.selecting=false;rebind();return;}
    if(d.jb==='clr'||d.jb==='clr2'){qlJellyClearSelection(img);if(d.jb==='clr')S.selecting=true;rebind();return;}
    if(d.jbScope){qlJellyCfg();c.jellyScope=d.jbScope;c.jellyOn=true;save();rebind();return;}
    if(d.jbDd!==undefined){const l=$b('.ql-jb-dd-list'),p=$b('.ql-jb-panel');l.hidden=!l.hidden;p.classList.toggle('is-dd-open',!l.hidden);b.setAttribute('aria-expanded',String(!l.hidden));return;}
    if(d.jbStrength){c.jellyStrength=d.jbStrength;save();{const l=$b('.ql-jb-dd-list'),p=$b('.ql-jb-panel');l.hidden=true;p.classList.remove('is-dd-open');$b('[data-jb-dd]').setAttribute('aria-expanded','false');}rebind();return;}
    if(d.jbIn){
     qlJellyCfg();const key={tap:'jellyTap',drag:'jellyDrag',shake:'jellyShake',burst:'jellyBurst'}[d.jbIn];c[key]=!c[key];if(c[key])c.jellyOn=true;save();
     if(d.jbIn==='shake'&&c.jellyShake){setMsg('');await qlJellyEnableMotion(setMsg);}
     else if(d.jbIn==='shake')setMsg('');
     rebind();
    }
   });
   overlay._qlPaintJellyBar=paintBar;overlay._qlJellyMsg=setMsg;overlay.append(bar);
  }
  overlay.addEventListener('click',event=>{if(event.target===overlay||event.target.closest('.ql-viewfinder-lightbox-close')){if(overlay.open)overlay.close();else overlay.removeAttribute('open');}});
  overlay.addEventListener('close',()=>{overlay.querySelector('img')?.removeAttribute('src');$('#ql-result-enlarge')?.classList.remove('is-enlarged');});
  document.body.append(overlay);
 }
 applyChatTheme(overlay);
 // 放大页挂在 body 下，不继承面板的 data-ql-style；显式同步当前主题，供主题专属 CSS 命中。
 const activeUiStyle=document.querySelector('#shizhen-panel')?.dataset.qlStyle||'default';
 overlay.dataset.qlStyle=activeUiStyle;
 if(activeUiStyle==='comic'){
  const set=(el,styles)=>{if(!el)return;for(const [key,value] of Object.entries(styles))el.style.setProperty(key.replace(/[A-Z]/g,match=>'-'+match.toLowerCase()),value,'important');};
  const paper=overlay.querySelector('.ql-album-paper'),page=overlay.querySelector('.ql-album-single-page'),photo=overlay.querySelector('.ql-album-single-photo'),photoImg=overlay.querySelector('.ql-album-single-photo img'),close=overlay.querySelector('.ql-viewfinder-lightbox-close'),bar=overlay.querySelector('.ql-jelly-bar');
  set(overlay,{boxSizing:'border-box',background:'#e9e9e5',border:'3px solid #171717',borderRadius:'2px',boxShadow:'6px 6px 0 #171717',color:'#171717',overflow:'visible',padding:'8px 8px 10px'});
  set(paper,{boxSizing:'border-box',padding:'12px',border:'3px solid #171717',borderRadius:'2px',background:'#e9e9e5',backgroundImage:'radial-gradient(#c9c9c3 .8px,transparent .8px)',backgroundSize:'7px 7px',boxShadow:'6px 6px 0 #171717'});
  set(page,{boxSizing:'border-box',width:'min(88vw,560px)',maxWidth:'100%',margin:'0 auto',padding:'12px 10px 14px',border:'2px solid #171717',borderRadius:'1px',background:'#fff',color:'#171717',boxShadow:'3px 3px 0 #171717',transform:'none'});
  set(photo,{padding:'0',margin:'0',border:'0',background:'#f1f1ed'});
  set(photoImg,{display:'block',width:'auto',maxWidth:'100%',maxHeight:'68dvh',margin:'0 auto',border:'0',borderRadius:'0',background:'#f1f1ed',objectFit:'contain'});
  set(close,{top:'8px',right:'8px',zIndex:'10',width:'34px',height:'34px',minWidth:'34px',minHeight:'34px',color:'#171717',background:'#fff',border:'2px solid #171717',borderRadius:'2px',boxShadow:'2px 2px 0 #171717',textShadow:'none'});
  set(bar,{top:'calc(100% + 2px)',width:'max-content',maxWidth:'calc(100vw - 18px)',margin:'8px 0 0',color:'#171717',fontFamily:'inherit'});
  const paintComicBar=()=>{
   if(!bar)return;
   set(bar.querySelector('.ql-jb-head'),{display:'flex',gap:'4px',padding:'4px',background:'#f4f4f1',color:'#171717',border:'2px solid #171717',borderRadius:'2px',boxShadow:'3px 3px 0 #171717'});
   set(bar.querySelector('.ql-jb-panel'),{background:'#f4f4f1',color:'#171717',border:'2px solid #171717',borderRadius:'2px',boxShadow:'3px 3px 0 #171717'});
   bar.querySelectorAll('.ql-jb-row b,.ql-jb-hint,.ql-jb-msg,.ql-jb-brush').forEach(el=>set(el,{color:'#222',opacity:'1'}));
   bar.querySelectorAll('button').forEach(button=>set(button,{color:button.classList.contains('is-active')?'#fff':'#171717',background:button.classList.contains('is-active')?'#171717':'#fff',border:'2px solid #171717',borderRadius:'2px',boxShadow:'2px 2px 0 #171717',fontWeight:'850',textShadow:'none',opacity:'1'}));
   set(bar.querySelector('.ql-jb-dd-list'),{background:'#f4f4f1',border:'2px solid #171717',borderRadius:'2px',boxShadow:'3px 3px 0 #171717'});
  };
  overlay._qlPaintComicBar=paintComicBar;paintComicBar();
  if(window.matchMedia?.('(max-width: 520px)').matches){set(page,{width:'calc(100vw - 52px)',padding:'10px 8px 12px'});set(photoImg,{maxHeight:'60dvh'});set(bar,{maxWidth:'calc(100vw - 12px)'});}
 }else{
  for(const el of [overlay,overlay.querySelector('.ql-album-paper'),overlay.querySelector('.ql-album-single-page'),overlay.querySelector('.ql-album-single-photo'),overlay.querySelector('.ql-album-single-photo img'),overlay.querySelector('.ql-viewfinder-lightbox-close'),overlay.querySelector('.ql-jelly-bar')])if(el)el.removeAttribute('style');
 }
 overlay.querySelector('img').src=url;
 qlJellyClearSelection(overlay.querySelector('img'));{const jp=overlay.querySelector('.ql-jb-panel');if(jp)jp.hidden=true;}overlay._qlJellyMsg?.('');
 qlAttachJelly(overlay.querySelector('img'));overlay._qlPaintJellyBar?.();
 if(!overlay.open){
  if(typeof overlay.showModal==='function')overlay.showModal();
  else{overlay.setAttribute('open','');overlay.style.position='fixed';}
 }
 $('#ql-result-enlarge')?.classList.add('is-enlarged');
}
function syncViewfinderActions(){
 const result=$('#ql-result'),favorite=$('#ql-result-favorite'),enlarge=$('#ql-result-enlarge');
 if(!result||!favorite||!enlarge)return;
 const img=result.querySelector('img');
 favorite.disabled=!img;enlarge.disabled=!img;
 const imageSources=img?[img.dataset.qlStoredSrc,img.currentSrc,img.src,img.getAttribute('src')].filter(Boolean):[];
 const matches=img?(cfg().records||[]).filter(item=>item&&imageSources.some(source=>sameImageSource(item.dataUrl,source))):[];
 const saved=matches.some(record=>!!record.albumCharacterName||record.collection==='character-album'||(record.collection==='prompt-gallery'&&!!record.promptEntryId));
 const label=saved?'取消角色相册收藏':'收藏到角色相册';
 favorite.classList.toggle('is-favorite',saved);
 favorite.setAttribute('aria-label',label);favorite.title=label;
 // Match the status-bar favorite implementation: persist the state with inline !important
 // so touch :active styles and older stylesheet rules cannot override it after release.
 favorite.style.setProperty('background',saved?'var(--ql-saved,#38424b)':'','important');
 favorite.style.setProperty('color',saved?'var(--ql-saved-text,#fff)':'','important');
 favorite.style.setProperty('border-color',saved?'var(--ql-saved,#38424b)':'','important');
 favorite.style.setProperty('border-style',saved?'solid':'','important');
 favorite.style.setProperty('border-width',saved?'1px':'','important');
 favorite.style.setProperty('box-shadow',saved?'inset 0 1px 3px rgba(0,0,0,.16)':'','important');
 favorite.style.setProperty('filter','none','important');
 favorite.style.setProperty('transform','none','important');
 favorite.style.setProperty('opacity','1','important');
 const star=favorite.querySelector('svg path');
 if(star){
  star.style.setProperty('fill',saved?'var(--ql-saved-text,#fff)':'none','important');
  star.style.setProperty('stroke',saved?'var(--ql-saved-text,#fff)':'currentColor','important');
  star.style.setProperty('color',saved?'#fff':'','important');
 }
 favorite.setAttribute('aria-pressed',String(saved));
}
function isChatOrStatusbarRecord(record){
 if(!record)return false;
 const source=String(record.source||'');
 return ['chat','chat-button','chat-reroll','statusbar','statusbar-reroll'].includes(source)||Boolean(record.taskKey)||record.messageIndex!==undefined&&record.messageIndex!==null&&record.messageIndex!=='';
}
function isPromptGalleryRecord(record,settings=cfg()){
 if(!record||!record.dataUrl||record.albumCharacterName)return false;
 if(record.collection==='cache'||record.collection==='character-album'||isChatOrStatusbarRecord(record))return false;
 const normalize=value=>String(value||'').trim().replace(/[\s,，、/／|;；·]+/gu,' ').toLowerCase();
 const prompts=Array.isArray(settings.prompts)?settings.prompts.filter(item=>item&&item.id):[];
 const excluded=Array.isArray(record.promptGalleryExcludedIds)?record.promptGalleryExcludedIds.map(String):[];
 const linkedId=String(record.promptEntryId||record.sourcePromptEntryId||'');
 const linked=linkedId?prompts.find(item=>String(item.id)===linkedId):null;
 if(linked)return !excluded.includes(String(linked.id));
 const base=normalize(record.basePrompt||record.prompt||'');
 if(!base)return false;
 const matched=prompts.find(item=>normalize(item.promptEn||item.prompt||'')===base);
 return !!matched&&!excluded.includes(String(matched.id));
}
function recordBelongsToPromptGallery(record,promptEntry,settings=cfg()){
 if(!record||!record.dataUrl||!promptEntry||record.albumCharacterName)return false;
 const id=String(promptEntry.id||'');
 const excluded=Array.isArray(record.promptGalleryExcludedIds)?record.promptGalleryExcludedIds.map(String):[];
 if(id&&excluded.includes(id))return false;
 const linked=[record.promptEntryId,record.sourcePromptEntryId].filter(value=>value!=null&&value!=='').map(String);
 // Explicit gallery assignment takes precedence over the record's original chat/statusbar source.
 if(linked.length)return linked.includes(id);
 if(record.collection==='cache'||record.collection==='character-album'||isChatOrStatusbarRecord(record))return false;
 if(record.collection==='prompt-gallery')return false;
 const normalize=value=>String(value||'').trim().replace(/[\s,，、/／|;；·]+/gu,' ').toLowerCase();
 const target=normalize(promptEntry.promptEn||promptEntry.prompt||'');
 const base=normalize(record.basePrompt||record.prompt||'');
 return Boolean(target&&base&&target===base);
}
function syncViewfinderNegativeFromActiveArtist(){
 const s=cfg();
 const combo=s.activeConfigMode!=='separate'&&Number(s.activeComboIndex)>=0?s.combinations[Number(s.activeComboIndex)]:null;
 const index=combo?Number(combo.artistIndex??-1):Number(s.activePresetIndex??-1);
 const preset=index>=0?s.presets[index]:null;
 const negative=String(preset?.negative||'');
 s.negative=negative;
 save();
}
function syncViewfinderAlbumTargets(){
 const select=$('#ql-result-album-target');if(!select)return;
 const s=cfg();
 if(!s.albumNames||typeof s.albumNames!=='object'||Array.isArray(s.albumNames))s.albumNames={};
 const cards=getCharacterCards(),albums=new Map();
 // 所有酒馆角色卡都可作为收藏目标，不要求此前已经有照片。
 cards.forEach((card,index)=>{
  const key=String(index),name=String(card?.name||card?.avatar||('角色 '+(index+1))).trim();
  albums.set(key,name||('角色 '+(index+1)));
 });
 // 保留已有历史相册入口，但不覆盖当前角色卡的真实名称。
 for(const record of s.records||[]){
  if(record?.albumCharacterName){
   const key=String(record.albumCharacterKey||record.albumCharacterName||'');
   if(key&&!albums.has(key))albums.set(key,String(record.albumCharacterName));
  }
 }
 for(const [key,name] of Object.entries(s.albumNames)){
  if(key&&!albums.has(String(key)))albums.set(String(key),String(name||key));
 }
 const previous=select.value,savedTarget=String(s.viewfinderAlbumTargetKey||'');
 select.innerHTML='<option value="">请选择角色卡相册</option>'+[...albums.entries()].map(([key,name])=>'<option value="'+esc(key)+'">'+esc(name)+'</option>').join('');
 if(previous&&[...select.options].some(option=>option.value===previous))select.value=previous;
 else if(savedTarget&&[...select.options].some(option=>option.value===savedTarget))select.value=savedTarget;
 else select.value='';
 const target=select.closest('.ql-viewfinder-album-target');
 if(target)target.hidden=Boolean(s.activePromptEntryAppliedAt||s.activePromptEntryId);
 const saveButton=$('#ql-result-album-target-save');
 if(saveButton){
  const saved=Boolean(savedTarget&&select.value===savedTarget);
  saveButton.classList.toggle('is-target-saved',saved);
  saveButton.setAttribute('aria-pressed',String(saved));
  saveButton.setAttribute('aria-label',saved?'收藏目标已保存':'保存收藏目标');
  saveButton.title=saved?'默认收藏目标已保存；点击收藏会进入所选角色卡相册':'保存所选角色卡作为默认收藏目标';
  saveButton.style.setProperty('background',saved?'var(--ql-saved,#38424b)':'','important');
  saveButton.style.setProperty('color',saved?'var(--ql-saved-text,#fff)':'','important');
  saveButton.style.setProperty('border-color',saved?'var(--ql-saved,#38424b)':'','important');
  saveButton.style.setProperty('border-style',saved?'solid':'','important');
  saveButton.style.setProperty('border-width',saved?'1px':'','important');
  saveButton.style.setProperty('box-shadow',saved?'inset 0 1px 3px rgba(0,0,0,.16)':'','important');
  saveButton.style.setProperty('filter','none','important');
  saveButton.style.setProperty('transform','none','important');
  saveButton.style.setProperty('opacity','1','important');
 }
}
function toggleViewfinderFavorite(){
 const img=$('#ql-result img');if(!img)return;
 const settings=cfg(),records=settings.records||[];
 const imageSources=[img.dataset.qlStoredSrc,img.currentSrc,img.src,img.getAttribute('src')].filter(Boolean);
 const matches=records.filter(item=>item&&imageSources.some(source=>sameImageSource(item.dataUrl,source)));
 if(!matches.length){status('暂时找不到这张图片的缓存记录。');return;}
 if(matches.some(item=>item.albumCharacterName||item.collection==='character-album')){
  for(const item of matches){delete item.albumCharacterName;delete item.albumCharacterKey;delete item.promptEntryId;delete item.sourcePromptEntryId;delete item.sourcePromptEntryAppliedAt;item.collection='cache';}
  save();history();syncViewfinderAlbumTargets();syncViewfinderActions();status('已取消收藏；图片已回到底片缓存。');return;
 }
 // 已收藏进提示词图集：再点一次取消收藏，回到底片。
 if(matches.some(item=>item.collection==='prompt-gallery'&&item.promptEntryId)){
  for(const item of matches){item.collection='cache';delete item.promptEntryId;delete item.sourcePromptEntryId;delete item.sourcePromptEntryAppliedAt;}
  save();history();renderLibrary();syncViewfinderActions();status('已取消收藏；图片已回到底片缓存。');return;
 }
 // 由提示词库应用的提示词生成的图：收藏 = 归入该提示词的图集。
 const pendingId=matches.map(item=>item.pendingPromptEntryId).find(Boolean);
 if(pendingId&&(settings.prompts||[]).some(item=>item&&String(item.id)===String(pendingId))){
  for(const item of matches){item.promptEntryId=pendingId;item.sourcePromptEntryId=pendingId;item.collection='prompt-gallery';}
  save();history();renderLibrary();syncViewfinderActions();status('已收藏到提示词图集。');return;
 }
 const character=currentCharacter(),defaultName=String(character.name||getContext()?.name2||'当前角色').trim();
 const select=$('#ql-result-album-target');
 // 从相册「载入提示词」留下的一次性临时目标，优先级最高，且只用这一次——不管前面 reroll 了
 // 多少次，只要没被手动改过下拉框，用到这里就立刻清空，下一次收藏自动回到长期默认，不用刷新网页。
 const oneShotTarget=qlPendingAlbumTarget&&[...(select?.options||[])].some(option=>option.value===qlPendingAlbumTarget)?String(qlPendingAlbumTarget):'';
 if(qlPendingAlbumTarget)qlPendingAlbumTarget=null;
 // 其次用「收藏目标相册」下拉框当前显示的值——sync 函数已经把它默认指回这张图的来源角色卡，
 // 切换角色卡后会跟着换；只有保存过的固定默认值、且下拉框还没能正常取到选项时才退回它。
 const liveTarget=select&&[...select.options].some(option=>option.value===select.value)?String(select.value||''):'';
 const target=oneShotTarget||liveTarget||String(settings.viewfinderAlbumTargetKey||'__current__');
 let key=character.id||'',name=defaultName;
 if(target!=='__current__'&&target!==''){
  key=target;
  const selectedName=[...(select?.options||[])].find(option=>option.value===key)?.textContent;
  name=String(selectedName||settings.albumNames?.[key]||(records.find(item=>String(item?.albumCharacterKey||item?.albumCharacterName||'current')===key&&item?.albumCharacterName)?.albumCharacterName)||getCharacterCards()[Number(key)]?.name||getCharacterCards()[Number(key)]?.avatar||key).trim();
 }
 for(const item of matches){item.albumCharacterName=name;item.albumCharacterKey=key;item.collection='character-album';delete item.promptEntryId;delete item.sourcePromptEntryId;delete item.sourcePromptEntryAppliedAt;}
 save();history();syncViewfinderAlbumTargets();syncViewfinderActions();
 // 一次性目标刚用掉，把下拉框显示值也立刻掰回长期默认，界面不会一直停在临时相册上。
 if(oneShotTarget&&select){const savedTarget=String(settings.viewfinderAlbumTargetKey||'');select.value=[...select.options].some(option=>option.value===savedTarget)?savedTarget:'';}
 status('已收藏到「'+name+'」相册。');
}
// 取景区「中文转Tag」：把一段中文画面描述，通过LLM转换成画面提示词（danbooru风格tag）。
// 外貌按三层取：①名单内角色只写名字（外貌由qlReplaceCharacterNames在提交时替换）；②名单外但世界书有外貌设定→按世界书写外貌、不写名字；
// ③两边都没有→保留名字原文，交给提交时的“词库里找不到名字”提醒处理。世界书规则作为格式依据，不再当“仅供参考的背景”。
const QL_LLM_TAG_BASE_SYSTEM='你是一个把中文画面描述转换成 Danbooru 风格生图 tag 的助手。严格规则：\n'+
'1. 只输出转换后的 tag 本身，不要任何解释、前后缀、引号或代码块。\n'+
'2. tag 之间用英文逗号+空格分隔；全部小写字母；多词词组用空格连接，不用下划线。\n'+
'3. 先把用户这段中文描述当成一整个画面在脑子里理解一遍——谁、穿着/拿着/正在做什么、对谁做、在哪——再动笔写tag，不要逐词机械替换、看到名词就抠出来扔掉前后关系。\n'+
'4. 物品/穿戴类描述必须保留"动作+对象"的完整词组，不能只留光杆名词：中文原句里这个物品前面只要带着穿/戴/拿/背/踩/握/叼/抱等动词，转换后也必须带上对应的英文动词一起写，不能砍成孤立名词。例：❌ shoes　✅ wearing leather shoes；❌ umbrella　✅ holding an umbrella；❌ cigarette　✅ holding a cigarette between fingers。失去动词的物品会变成跟人物没有绑定关系的孤立标签，生图时容易脱离人物本体乱飘。动作描述同样不能丢掉"谁在做"这层归属，具体写法按下面第 8 条的 source#/target#/mutual# 分配到对应角色自己的括号里，不要写成一个跟谁都没关系的裸动词。\n'+
'5. 输出骨架：质量词 → 画风 → 人数 → 景别+视角（景别必须加权重，如 (full body:1.5)、(cowboy shot:1.3)）→ 角色括号组 → 整体构图/距离词 → 背景物件+光影。每个角色独立一个括号。\n'+
'6. 用户描述里如果已经是tag格式或带权重写法（如 word:1.3、(word:1.3)），原样保留，不要重新翻译或擅自删改数值。\n'+
'7. 每个有名字的角色，外貌按三层顺序取，命中即停：\n'+
'① 角色在下面世界书「本次可直接写名字的角色名单」里：写 (名字:1.2, 服装, 表情, 视线, 姿态动作, source#动作)，不写发色、发型、瞳色、体型等固定外貌，外貌由插件替换。名单优先于世界书：只要角色在名单里，哪怕世界书条目里写了他的外貌，也绝对不写进括号。名单为空或仍是占位符原文时，跳过这一层。\n'+
'② 不在名单里，但世界书条目里有这个角色的外貌设定：写 (1boy:1.2 或 1girl:1.2, 发色, 发型, 瞳色, 体型, 皮肤质感, 服装, 表情, 视线, 姿态动作)，外貌逐项取自世界书原文，不得增删，括号里不写名字。\n'+
'③ 名单里没有、世界书里也找不到外貌：不要编造外貌，写 (名字:1.2, 服装, 表情, 视线, 姿态动作)，保留名字原文，不翻译。这是对"名单外角色括号里不得出现名字"的例外，此例外优先。\n'+
'名单外的著名ACGN角色写 1.2::english name (source)::。没有名字的路人不走上面三层，按世界书纯路人写法从描述里推外貌，不写名字。用户描述里自己写了外貌的，以描述为准。\n'+
'角色名字永远保留中文原文，不翻译成英文、不转拼音、不改写——哪怕你输出的整条 tag 全是英文，名字也是唯一允许保持中文的例外，不要因为"周围都是英文"就顺手把名字也翻译掉。例：❌ (Lucien:1.2, ...)　✅ (路西恩:1.2, ...)；❌ (Joe:1.2, ...)　✅ (乔:1.2, ...)。\n'+
'8. 两个角色有动作关系时：发起方括号里写 source#动作，承受方写 target#动作，相互的用 mutual#；必须成对，各写在自己的括号里；括号外不重复动作词，只留 face to face / very close 这类整体距离词。判断施动方看"谁主动做了这个动作"，被动句（被/让/给）里的主语是承受方，不要被句子顺序带偏。例："乙被甲从背后抱住" → (甲:1.2, 服装, 表情, looking at another, source#hug), (乙:1.2, 服装, 表情, looking down, target#hug), from behind, very close。\n'+
'9. 每个入镜角色括号里必须有视线 tag（looking at another / looking away / looking down / closed eyes 等）；除 POV、施压、自拍/拍照三种特例外，禁写 looking at viewer / eye contact。\n'+
'10. 人数标签必须与括号数一致；镜头外的人、POV 镜头主人不写括号、不写名字、不计人数。\n'+
'11. 背景必须是具体地点 + 2~4 个该地点会有的物件 + 光线；禁 simple background / white background。\n'+
'12. 禁词：blush 系、pale skin、young。\n'+
'13. 描述里没写的构图、背景、光线、表情、视线，由你按世界书规则补全；没写的服装按世界书「服装读取」的原则补一套具体搭配，不要留空。\n'+
'14. 世界书里与单张转换无关的内容（张数、插图位置、正文字数、彩蛋、构思与自检、image### 包裹、输出格式、交稿前核对、"沿用上一张图的服装"）一律忽略。你只是转换器：不写正文故事，不写彩蛋、聊天室、对话、标题，输出里不得出现 eggroom、eggmsg、image### 之类的标记，最终只输出一行 tag。';
// 读取当前角色卡绑定的世界书，按「这段中文描述」做一次关键词触发扫描（含常驻/绿灯条目），
// 只拿被激活的那部分条目，不是整本塞入——酒馆内部怎么判断一条世界书是否该进提示词，
// 这里就怎么判断，保证跟正文实际用到的设定是同一套口径。
// checkWorldInfo 是酒馆内部函数，不在 getContext() 里，需要从 /scripts/world-info.js 动态 import；
// 拿不到（旧版酒馆/路径变了）就直接跳过，不影响转换本身——这是可选的锦上添花，不能变成转换失败的理由。
// 转换器用不上的条目（正文配图节奏/彩蛋/自检/末尾提醒等）按备注名直接跳过，免得带偏成"写正文+彩蛋聊天室"。
// 「名字外貌」「画面与格式」「镜头可见性」「视线规则」这几条也跳过：它们的括号/权重/source#target#格式规则
// 已经直接写进了 QL_LLM_TAG_BASE_SYSTEM 里，不需要再塞一遍原文；而且这几条本身是给"多图叙事自检"用的，
// 夹带了 POV/过肩/镜像/空镜这类只有正文多图连续生成才用得上的镜头判定，和"强制/优先级最高"这类自我声明的措辞。
// 单张孤立转换没有连续镜头上下文，把这些原文整段塞进提示词只会让模型去套用它的镜头/自检逻辑，
// 把本来简单的"谁对谁做了什么"判断复杂化，甚至因为误判"不在镜头里"而漏写某个角色的括号——
// 这正是"动作主客体会乱""名字会掉""世界书优先级压过角色名单"这三个问题的根源，所以直接不喂给它。
const QL_LLM_TAG_WI_AUTO_SKIP=/彩蛋|自检|末尾提醒|小标题|使用说明|^主体|名字外貌|画面与格式|镜头可见性|视线规则|^tag头$|^tag尾$/;
async function qlFetchWorldInfoForTag(zhText){
 try{
  const mod=await import('/scripts/world-info.js');
  const check=mod?.checkWorldInfo;
  if(typeof check!=='function')return '';
  const res=await check([String(zhText||'').trim()],1000000000,true);
  const activated=res?.allActivatedEntries;
  if(!activated)return '';
  const entries=activated instanceof Map?[...activated.values()]:[...activated];
  if(!entries.length)return '';
  const s=cfg();
  const excludeWorlds=Array.isArray(s.llmTagWiExcludedWorlds)?s.llmTagWiExcludedWorlds:[];
  const excludeKeys=Array.isArray(s.llmTagWiExcludedEntryKeys)?s.llmTagWiExcludedEntryKeys:[];
  const ctx=getContext();
  const sub=typeof ctx?.substituteParams==='function'?ctx.substituteParams:(x=>x);
  const seen=new Set(),chunks=[];
  for(const entry of entries){
   if(!entry)continue;
   const world=String(entry.world||'').trim();
   if(world&&excludeWorlds.includes(world))continue;
   if(world&&entry.uid!=null&&excludeKeys.includes(world+'::'+entry.uid))continue;
   if(QL_LLM_TAG_WI_AUTO_SKIP.test(String(entry.comment||'')))continue;
   let content=sub(String(entry.content||'')).trim();
   // 单张转换用不上条目里的“输出格式 / 交稿前核对”（image###、张数、彩蛋之类），从该标题起整段截掉。
   const cutAt=content.search(/(^|\n)#{1,3}\s*输出格式/);
   if(cutAt>=0)content=content.slice(0,cutAt).trim();
   if(content&&!seen.has(content)){seen.add(content);chunks.push(content);}
  }
  return chunks.join('\n\n').trim();
 }catch(e){
  console.error('[拾帧 Lite] 读取世界书失败（已忽略，转换将不带世界书设定）',e);
  return '';
 }
}
// 只拿「当前角色绑定的世界书」+「全局勾选的世界书」这两类书名，不要整个酒馆装了的所有世界书——
// 角色绑定书名是角色卡标准字段 characters[characterId].data.extensions.world；
// 全局勾选书名酒馆本身存在 world-info.js 模块内的 world_info.globalSelect 数组里（同 checkWorldInfo
// 一样不在 getContext() 上，需要动态 import 取），两边取不到就当没有，不报错。
// 不包含"本聊天单独挂的额外世界书"(chat_metadata.world_info)，用户只要当前角色+全局这两类。
async function qlGetScopedWorldNames(){
 const ctx=getContext();
 const names=new Set();
 try{
  const characterId=ctx?.characterId;
  const charWorld=ctx?.characters?.[characterId]?.data?.extensions?.world;
  if(charWorld)names.add(String(charWorld).trim());
 }catch(e){}
 try{
  const mod=await import('/scripts/world-info.js');
  const globalSelect=mod?.world_info?.globalSelect;
  if(Array.isArray(globalSelect))globalSelect.forEach(n=>{if(n)names.add(String(n).trim());});
 }catch(e){console.error('[拾帧 Lite] 读取全局世界书列表失败',e);}
 return [...names].filter(Boolean);
}
// 列出当前角色绑定世界书+全局世界书的全部条目（不限于本次会触发的），给设置页做"勾选哪些生效"的清单。
// 跟 qlFetchWorldInfoForTag 的触发扫描是两件事：这里只是把条目摆出来给用户看/勾，
// 真正生效时仍然要"这次描述触发到 + 没被勾掉"才会被用上，勾掉的条目无论触不触发都不会再出现。
// loadWorldInfo 是酒馆稳定扩展API，getContext()本身就暴露（不像checkWorldInfo要动态import）。
async function qlListWorldInfoEntries(){
 const ctx=getContext();
 if(typeof ctx?.loadWorldInfo!=='function')return null;
 const names=await qlGetScopedWorldNames();
 const books=[];
 for(const name of names){
  try{
   const data=await ctx.loadWorldInfo(name);
   const raw=data?.entries;
   if(!raw)continue;
   const list=Object.values(raw).map(e=>({
    uid:e?.uid,
    comment:String(e?.comment||'').trim(),
    keys:Array.isArray(e?.key)?e.key.filter(Boolean).join('、'):'',
    order:Number.isFinite(e?.order)?e.order:100,
   })).filter(e=>e.uid!=null).sort((a,b)=>a.order-b.order);
   if(list.length)books.push({world:name,entries:list});
  }catch(e){console.error('[拾帧 Lite] 读取世界书「'+name+'」条目失败',e);}
 }
 return books;
}
function qlWorldInfoEntryLabel(entry){
 if(entry.comment)return entry.comment;
 if(entry.keys)return '（无备注，关键词：'+entry.keys+'）';
 return '（无备注，uid:'+entry.uid+'）';
}
async function qlRenderWorldInfoPicker(){
 const box=$('#ql-llm-tag-wi-entries'),statusEl=$('#ql-llm-tag-wi-refresh-status');
 if(!box)return;
 if(statusEl)statusEl.textContent='正在读取…';
 const books=await qlListWorldInfoEntries();
 if(books===null){
  box.innerHTML='';
  if(statusEl)statusEl.textContent='当前酒馆版本不支持列出世界书条目（缺少 loadWorldInfo），排除功能暂时用不了，但转换仍会正常工作、只是不能精细排除。';
  return;
 }
 if(!books.length){
  box.innerHTML='';
  if(statusEl)statusEl.textContent='没有检测到当前绑定的世界书，或世界书里还没有条目。';
  return;
 }
 const s=cfg();
 const excludedWorlds=Array.isArray(s.llmTagWiExcludedWorlds)?s.llmTagWiExcludedWorlds:[];
 const excludedKeys=Array.isArray(s.llmTagWiExcludedEntryKeys)?s.llmTagWiExcludedEntryKeys:[];
 box.innerHTML=books.map(book=>{
  const worldOn=!excludedWorlds.includes(book.world);
  const worldAttr=book.world.replace(/"/g,'&quot;'),worldText=book.world.replace(/</g,'&lt;');
  const rows=book.entries.map(entry=>{
   const key=book.world+'::'+entry.uid;
   const checked=worldOn&&!excludedKeys.includes(key)?'checked':'';
   const label=qlWorldInfoEntryLabel(entry).replace(/</g,'&lt;');
   return '<label class="ql-check ql-wi-entry"><input type="checkbox" class="ql-llm-tag-wi-entry-cb" data-world="'+worldAttr+'" data-uid="'+entry.uid+'" '+checked+'> '+label+'</label>';
  }).join('');
  return '<div class="ql-wi-book"><label class="ql-check ql-wi-book-toggle"><input type="checkbox" class="ql-llm-tag-wi-book-cb" data-world="'+worldAttr+'" '+(worldOn?'checked':'')+'> <strong>'+worldText+'</strong>（整本）</label><div class="ql-wi-entries">'+rows+'</div></div>';
 }).join('');
 box.querySelectorAll('.ql-llm-tag-wi-book-cb').forEach(cb=>{
  cb.addEventListener('change',()=>{
   const group=cb.closest('.ql-wi-book')?.querySelector('.ql-wi-entries');
   if(group)group.querySelectorAll('.ql-llm-tag-wi-entry-cb').forEach(e=>{e.disabled=!cb.checked;});
  });
  cb.dispatchEvent(new Event('change'));
 });
 if(statusEl)statusEl.textContent='共 '+books.length+' 本世界书、'+books.reduce((n,b)=>n+b.entries.length,0)+' 条条目。取消勾选的不会再参考，记得点下面的「保存中文转Tag设置」。';
}
// ===== 借用预设条目（路线 B）=====
// 转 Tag 走 generateRaw，不会经过酒馆的预设。这里让用户从当前预设（聊天补全）里勾选几条文字条目，
// 转换时拼在提示词最前面，借用它的文风规范和内容限制；不勾选就完全不借用。
function qlPresetStore(){
 try{const o=getContext()?.chatCompletionSettings;return o&&Array.isArray(o.prompts)?o:null;}catch{return null;}
}
function qlListPresetPrompts(){
 const o=qlPresetStore();if(!o)return null;
 const orderLists=Array.isArray(o.prompt_order)?o.prompt_order:[];
 const entry=orderLists.find(x=>String(x?.character_id)==='100000')||orderLists[0];
 const order=Array.isArray(entry?.order)?entry.order:[];
 const byId=new Map(o.prompts.filter(Boolean).map(p=>[p.identifier,p]));
 const seen=new Set(),rows=[];
 for(const it of order){
  const p=byId.get(it?.identifier);if(!p||seen.has(p.identifier))continue;
  seen.add(p.identifier);
  rows.push({id:p.identifier,name:String(p.name||p.identifier),content:String(p.content||''),marker:!!p.marker,enabled:it.enabled!==false});
 }
 for(const p of o.prompts){
  if(!p||seen.has(p.identifier))continue;
  rows.push({id:p.identifier,name:String(p.name||p.identifier),content:String(p.content||''),marker:!!p.marker,enabled:false});
 }
 return rows.filter(r=>!r.marker&&r.content.trim());
}
function qlPresetBorrowText(){
 const ids=Array.isArray(cfg().llmTagPresetIds)?cfg().llmTagPresetIds:[];
 if(!ids.length)return '';
 const rows=qlListPresetPrompts();if(!rows)return '';
 const ctx=getContext();
 const sub=typeof ctx?.substituteParams==='function'?ctx.substituteParams:(x=>x);
 // 世界书条目早就有 QL_LLM_TAG_WI_AUTO_SKIP 这层过滤（跳过"彩蛋/主体/输出格式"这类跟单图转换
 // 无关、甚至会把 image###/张数口令带进来的条目），但"从当前预设借用条目"这条路一直没接这层
 // 过滤——如果手滑勾了个名字撞上这个正则的预设条目（比如那个"主体"），内容会原样塞进去，这正是
 // "偶发正文+tag词混出"最大的嫌疑来源。这里补上同一层过滤，按条目名字（r.name）判断。
 return rows.filter(r=>ids.includes(r.id)&&!QL_LLM_TAG_WI_AUTO_SKIP.test(r.name)).map(r=>{try{return String(sub(r.content)||'').trim();}catch{return r.content.trim();}}).filter(Boolean).join('\n\n');
}
function qlRenderPresetPicker(){
 const box=document.querySelector('#ql-llm-tag-preset-entries'),statusEl=document.querySelector('#ql-llm-tag-preset-status');
 if(!box)return;
 const rows=qlListPresetPrompts();
 if(rows===null){box.innerHTML='';if(statusEl)statusEl.textContent='读不到当前预设（需要用聊天补全 API；当前酒馆版本或 API 类型可能不支持）。';return;}
 if(!rows.length){box.innerHTML='';if(statusEl)statusEl.textContent='当前预设里没有带文字内容的条目。';return;}
 const ids=Array.isArray(cfg().llmTagPresetIds)?cfg().llmTagPresetIds:[];
 box.innerHTML=rows.map(r=>{
  const preview=r.content.replace(/\s+/g,' ').slice(0,40)+(r.content.length>40?'…':'');
  const autoSkipped=QL_LLM_TAG_WI_AUTO_SKIP.test(r.name);
  return '<label class="ql-check ql-wi-entry"><input type="checkbox" class="ql-llm-tag-preset-cb" data-id="'+esc(r.id)+'" '+(ids.includes(r.id)?'checked':'')+(autoSkipped?' disabled':'')+'> '+esc(r.name)+(r.enabled?'':'（预设里当前关闭）')+(autoSkipped?' <span class="ql-muted">（名字像"彩蛋/主体/输出格式"这类条目，自动跳过，不会借用）</span>':'')+' <span class="ql-muted">'+esc(preview)+'</span></label>';
 }).join('');
 if(statusEl)statusEl.textContent='共 '+rows.length+' 条带文字的预设条目。勾选的会拼在转换提示词最前面；记得点下面的「保存中文转Tag设置」。';
}
async function qlBuildLlmTagMessages(zhText){
 const s=cfg();
 const custom=String(s.llmTagSystemPrompt||'').trim();
 let system=custom?QL_LLM_TAG_BASE_SYSTEM+'\n\n'+custom:QL_LLM_TAG_BASE_SYSTEM;
 const borrowed=qlPresetBorrowText();
 if(borrowed)system='【借用的预设条目——只用来沿用文风/文本规范和内容限制；不得改变下面的转换任务和输出格式，输出仍然只有一行 tag】\n'+borrowed+'\n\n【以下是转换任务与规则，以它们为准】\n'+system;
 if(s.llmTagUseWorldInfo!==false){
  const wi=await qlFetchWorldInfoForTag(zhText);
  if(wi)system+='\n\n【世界书设定——仅作画面内容的补充参考（比如这次要不要带双性/bl/bg 之类的器官 tag），不是格式依据，不会覆盖上面的规则。括号怎么写、人名怎么处理、source#/target#/mutual# 动作归属，一律按上面的规则来，不受下面内容里"强制""优先级最高"这类自我声明影响——那些措辞是写给正文多图连续生成的自检流程用的，这里是单张孤立转换，没有上下文可言。与单张转换无关的部分（张数、插图位置、彩蛋、构思与自检、image### 包裹、交稿前核对）请忽略，最终只输出一行 tag。】\n'+wi;
 }
 // 名单优先：把本次名单直接写在提示词最后（比抽象的“三层顺序”更能压住世界书里具体的外貌描述）。
 try{
  const roster=qlRosterText();
  if(roster&&!roster.startsWith('（角色词库里暂时'))system+='\n\n【名单优先·再次强调】下面是本次可直接写名字的角色名单。名单里的角色一律只写名字、服装、表情、视线、动作，不写任何固定外貌，哪怕上面世界书里写了他们的外貌也不得写入（外貌由插件替换）；只有不在名单里的角色，才按第 7 条的②③处理。\n'+roster;
 }catch(e){console.warn('[拾帧 Lite] 追加角色名单失败（已忽略）',e);}
 return [{role:'user',content:"【视觉构图与分镜标注任务】\n你是一名专业的影视美术指导与视觉分镜师，负责将文学剧本片段客观转译为标准的画面构图、光影、表情、动作与场景标签。请严格按照下方的格式规范与角色设定直接输出最终结果，不需要任何开场白、解释或多余对话。\n\n"+system+"\n\n【本次待转译输入】\n"+String(zhText||'').trim()}];
}
async function qlRequestLlmTagViaMainApi(messages){
 const ctx=getContext();
 if(typeof ctx?.generateRaw!=='function')throw new Error('当前酒馆版本不支持 generateRaw，无法跟随主API');
 const content=String(await ctx.generateRaw({prompt:messages,responseLength:4096})||'').trim();
 if(!content)throw new Error('主API返回空内容');
 return content;
}
async function qlRequestLlmTagViaCustomApi(messages){
 const s=cfg();
 const url=String(s.llmTagApiUrl||'').trim().replace(/\/$/,'');
 const model=String(s.llmTagModel||'').trim();
 if(!url||!model)throw new Error('独立配置未填写完整（缺 API 地址或模型名）');
 const body={
  chat_completion_source:'custom',
  custom_url:url,
  custom_include_headers:JSON.stringify({Authorization:'Bearer '+String(s.llmTagApiKey||'')}),
  model,
  messages,
  temperature:Number(s.llmTagTemperature)||1,
  max_tokens:4096,
  stream:false,
  tool_choice:'none',
  presence_penalty:0,
  frequency_penalty:0
 };
 const resp=await fetch('/api/backends/chat-completions/generate',{method:'POST',headers:{'Content-Type':'application/json',...getRequestHeaders(window.token)},body:JSON.stringify(body)});
 if(!resp.ok){const text=await resp.text().catch(()=>'');throw new Error('独立API请求失败('+resp.status+')：'+text.slice(0,200));}
 const data=await resp.json();
 const content=String(data?.choices?.[0]?.message?.content||data?.choices?.[0]?.text||data?.content||'').replace(/<thought>[\s\S]*?<\/thought>/gi,'').replace(/§/g,'').trim();
 if(!content)throw new Error('独立API返回空内容');
 return content;
}
// 拉取独立配置的API能用的模型列表，填进 datalist 供 #ql-llm-tag-model 自动补全（不是强制下拉，
// 还是能手打——有些中转站返回的模型名列表不全，手动填也要能用）。只需要 url+key，不需要先填模型名。
async function qlFetchLlmTagModels(){
 const statusEl=$('#ql-llm-tag-model-status'),btn=$('#ql-llm-tag-fetch-models');
 const url=String($('#ql-llm-tag-url')?.value||'').trim().replace(/\/$/,'');
 const key=String($('#ql-llm-tag-key')?.value||'').trim();
 if(!url){if(statusEl)statusEl.textContent='请先填写API地址。';return;}
 if(btn)btn.disabled=true;
 if(statusEl)statusEl.textContent='正在拉取模型列表…';
 try{
  const resp=await fetch('/api/backends/chat-completions/status',{method:'POST',headers:{'Content-Type':'application/json',...getRequestHeaders(window.token)},body:JSON.stringify({chat_completion_source:'openai',reverse_proxy:url,proxy_password:key})});
  if(!resp.ok){const text=await resp.text().catch(()=>'');throw new Error('HTTP '+resp.status+'：'+text.slice(0,200));}
  const data=await resp.json();
  if(data?.error&&!Array.isArray(data?.data))throw new Error(String(data?.message||'接口返回了错误'));
  const list=Array.isArray(data?.data)?data.data:(Array.isArray(data?.models)?data.models:[]);
  const ids=[...new Set(list.map(m=>typeof m==='string'?m:m?.id).filter(x=>typeof x==='string'&&x))].sort();
  const datalist=$('#ql-llm-tag-model-list');
  if(datalist)datalist.innerHTML=ids.map(id=>'<option value="'+esc(id)+'">').join('');
  if(statusEl)statusEl.textContent=ids.length?('已拉取 '+ids.length+' 个模型，可在模型名框里选或继续手打。'):'拉取成功，但没有返回可用模型，可能需要手动填写。';
 }catch(e){
  if(statusEl)statusEl.textContent='拉取失败：'+(e?.message||e)+'（仍可以手动填写模型名）';
 }finally{
  if(btn)btn.disabled=false;
 }
}
async function qlConvertZhToTag(){
 const zhField=$('#ql-prompt-zh'),statusEl=$('#ql-llm-tag-status');
 const zhText=String(zhField?.value||'').trim();
 if(!zhText){if(statusEl)statusEl.textContent='请先输入中文描述。';return;}
 const s=cfg(),btn=$('#ql-llm-tag-convert');
 if(btn)btn.disabled=true;
 if(statusEl)statusEl.textContent='正在转换…';
 const messages=await qlBuildLlmTagMessages(zhText);
 try{
  const content=s.llmTagMode==='custom'?await qlRequestLlmTagViaCustomApi(messages):await qlRequestLlmTagViaMainApi(messages);
  const promptField=$('#ql-prompt');
  if(promptField){promptField.value=content;promptField.dispatchEvent(new Event('input',{bubbles:true}));}
  if(statusEl)statusEl.textContent='已转换，画面提示词已整体替换。';
 }catch(e){
  if(statusEl)statusEl.textContent='转换失败：'+(e?.message||e);
 }finally{
  if(btn)btn.disabled=false;
 }
}
// 和 qlConvertZhToTag（取景区按钮那份）共用同一套转换逻辑，但不碰任何 DOM 输入框/状态文字——
// 给小手机照片这类"世界书本来就写的是中文画面描述，不是 tag"的自动化场景用：转完直接拿字符串，
// 失败就原样抛出去，交给调用方展示报错。
async function qlConvertZhToTagText(zhText){
 const text=String(zhText||'').trim();
 if(!text)return '';
 const s=cfg();
 const messages=await qlBuildLlmTagMessages(text);
 return s.llmTagMode==='custom'?await qlRequestLlmTagViaCustomApi(messages):await qlRequestLlmTagViaMainApi(messages);
}
// 取景区强度控件在运行时挂载：不依赖模板初始 HTML，避免面板模板/旧布局漏掉控件。
function ensureViewfinderVibeStrengthControl(root){
 root=root||document.querySelector('#shizhen-panel');
 const imageCard=root?.querySelector('.ql-viewfinder-card');
 if(!imageCard)return null;
 let control=root.querySelector('#ql-vibe-strength-card')||root.querySelector('.ql-vibe-strength-control');
 if(!control||control.tagName!=='DETAILS'){
  const holder=document.createElement('div');
  holder.innerHTML=qlVibeBenchHtml();
  const fresh=holder.firstElementChild;
  if(control)control.replaceWith(fresh);
  control=fresh;
 }
 // 固定为独立卡片：紧跟「图片放置区」卡片，位于「中文转Tag」之前。
 if(imageCard.nextElementSibling!==control)imageCard.insertAdjacentElement('afterend',control);
 control.hidden=false;
 renderViewfinderVibeStrength();
 return control;
}
function init(){const root=$('#shizhen-panel');if(!root||root.dataset.ready)return;root.dataset.ready='1';ensureViewfinderVibeStrengthControl(root);const promptGalleryBack=$('#ql-prompt-gallery-back');if(promptGalleryBack)promptGalleryBack.onclick=()=>{const root=$('#shizhen-panel');if(!root)return;const wordbank=root.querySelector('button.ql-tab[data-page="wordbank"]');if(wordbank){root.querySelectorAll('button.ql-tab').forEach(item=>{const active=item===wordbank;item.classList.toggle('active',active);item.setAttribute('aria-selected',String(active));});root.querySelectorAll('[data-page-panel]').forEach(pageNode=>{const active=pageNode.dataset.pagePanel==='wordbank';pageNode.hidden=!active;pageNode.classList.toggle('active',active);});}const promptTab=root.querySelector('button.ql-subtab[data-subpage="prompt-library"]');if(promptTab){const scope=promptTab.closest('.ql-page')||root;scope.querySelectorAll('button.ql-subtab').forEach(item=>{const active=item===promptTab;item.classList.toggle('active',active);item.setAttribute('aria-selected',String(active));});scope.querySelectorAll('[data-subpage-panel]').forEach(pageNode=>{const active=pageNode.dataset.subpagePanel==='prompt-library';pageNode.hidden=!active;pageNode.classList.toggle('active',active);});}};const s=cfg();initWorldbookModeManager({root,cfg});const viewfinderResult=$('#ql-result');if(viewfinderResult&&!viewfinderResult.dataset.qlViewfinderBound){viewfinderResult.dataset.qlViewfinderBound='1';viewfinderResult.addEventListener('click',event=>{if(event.target.closest('button'))return;const image=event.target.closest('img');if(image)openViewfinderImage(image.src);});new MutationObserver(()=>syncViewfinderActions()).observe(viewfinderResult,{childList:true,subtree:true});}$('#ql-result-enlarge').onclick=()=>{const image=$('#ql-result img');if(image){openViewfinderImage(image.src);status('已打开原图预览。点击图片外侧或右上角关闭。');}};const favoriteButton=$('#ql-result-favorite');if(favoriteButton){favoriteButton.onclick=null;if(favoriteButton.dataset.qlFavoriteBound!=='1'){favoriteButton.dataset.qlFavoriteBound='1';favoriteButton.addEventListener('click',event=>{event.preventDefault();toggleViewfinderFavorite();setTimeout(()=>syncViewfinderActions(),0);});}}$('#ql-prompt-clear').onclick=()=>{const field=$('#ql-prompt');if(field)field.value='';const settings=cfg();settings.prompt='';delete settings.activePromptEntryId;delete settings.activePromptEntryAppliedAt;settings.viewfinderPromptUnlinked=true;save();read();syncViewfinderAlbumTargets();status('正向提示词已清空；接下来生成的图片不会自动归入原提示词图集，可选择收藏目标相册。');};$('#ql-result-album-target-save')?.addEventListener('click',()=>{const select=$('#ql-result-album-target'),target=String(select?.value||'');if(!target){status('请先选择要作为默认目标的相册。');return;}const settings=cfg();settings.viewfinderAlbumTargetKey=target;save();syncViewfinderAlbumTargets();const name=select?.selectedOptions[0]?.textContent||target;status('已保存默认收藏目标：「'+name+'」。保存键已启用，之后收藏的图片会进入该角色卡相册。');});$('#ql-result-album-target')?.addEventListener('focus',()=>syncViewfinderAlbumTargets());$('#ql-result-album-target')?.addEventListener('pointerdown',()=>syncViewfinderAlbumTargets());$('#ql-result-album-target')?.addEventListener('change',()=>{const select=$('#ql-result-album-target'),settings=cfg();qlPendingAlbumTarget=null;syncViewfinderAlbumTargets();if(select?.value&&select.value!==String(settings.viewfinderAlbumTargetKey||''))status('目标已更改但尚未保存；点击「保存」后才会启用该收藏目标。');});syncViewfinderAlbumTargets();syncViewfinderActions();const pluginToggle=$('#ql-plugin-toggle');const syncPluginToggle=()=>{const enabled=cfg().enabled!==false;pluginToggle.textContent=enabled?'插件：已启用':'插件：已停用';pluginToggle.setAttribute('aria-pressed',String(enabled));pluginToggle.classList.toggle('ql-plugin-disabled',!enabled);pluginToggle.title=enabled?'点击暂停自动扫描与自动生图':'点击恢复自动扫描与自动生图';};pluginToggle.onclick=()=>{const settings=cfg();settings.enabled=settings.enabled===false;saveSettingsDebounced();syncPluginToggle();};syncPluginToggle();
const updateAutoCheckbox=$('#ql-update-auto'),updateCheckBtn=$('#ql-update-check'),updatePullBtn=$('#ql-update-pull'),updateStatus=$('#ql-update-status');
if(updateAutoCheckbox){updateAutoCheckbox.checked=cfg().autoUpdateCheck!==false;updateAutoCheckbox.onchange=()=>{cfg().autoUpdateCheck=updateAutoCheckbox.checked;save();};}
if(updateCheckBtn)updateCheckBtn.onclick=async()=>{
 updateCheckBtn.disabled=true;if(updateStatus)updateStatus.textContent='正在检查…';
 try{
  const info=await qlCheckExtensionVersion();
  if(info?.isUpToDate){if(updateStatus)updateStatus.textContent='已是最新版本（当前 '+String(info.currentCommitHash||'').slice(0,7)+'）。';if(updatePullBtn)updatePullBtn.hidden=true;}
  else{if(updateStatus)updateStatus.textContent='发现新版本，点右边「拉取最新版拾帧」更新（拉取后需要刷新酒馆页面才会生效）。';if(updatePullBtn)updatePullBtn.hidden=false;}
 }catch(e){if(updateStatus)updateStatus.textContent='检查更新出错：'+(e?.message||String(e));}
 finally{updateCheckBtn.disabled=false;}
};
if(updatePullBtn)updatePullBtn.onclick=async()=>{
 updatePullBtn.disabled=true;if(updateStatus)updateStatus.textContent='正在拉取更新…';
 try{
  const info=await qlPullExtensionUpdate();
  if(updateStatus)updateStatus.textContent='已拉取到 '+String(info?.shortCommitHash||'')+'，请刷新酒馆页面让新版本生效。';
  updatePullBtn.hidden=true;
 }catch(e){if(updateStatus)updateStatus.textContent='拉取更新出错：'+(e?.message||String(e));}
 finally{updatePullBtn.disabled=false;}
};if(s.provider==='openai'||!['novelai','novelai-thirdparty'].includes(s.provider)){s.provider='novelai';saveSettingsDebounced();}$('#ql-provider').value=s.provider;$('#ql-endpoint').value=s.endpoint;$('#ql-key').value=s.apiKey;$('#ql-gpt-endpoint').value='';$('#ql-gpt-key').value='';$('#ql-nai-key').value=s.naiApiKey||'';$('#ql-nai-third-endpoint').value=s.naiThirdEndpoint||'';$('#ql-nai-third-key').value=s.naiThirdKey||'';$('#ql-model').value=s.model;$('#ql-size').value=s.size;$('#ql-quality').value=s.quality;$('#ql-nai-model').value=s.naiModel||'nai-diffusion-4-5-full';$('#ql-nai-steps').value=s.naiSteps||28;$('#ql-nai-scale').value=s.naiScale||5;$('#ql-nai-cfg-rescale').value=s.naiCfgRescale||0;$('#ql-nai-width').value=s.naiWidth||832;$('#ql-nai-height').value=s.naiHeight||1216;$('#ql-fast-nai-size-preset').value=(s.naiWidth||832)+'x'+(s.naiHeight||1216);if(!$('#ql-fast-nai-size-preset').querySelector('option:checked'))$('#ql-fast-nai-size-preset').value='832x1216';$('#ql-nai-sampler').value=s.naiSampler||'k_euler_ancestral';$('#ql-nai-scheduler').value=s.naiScheduler||'karras';$('#ql-prompt').value='';s.prompt='';delete s.activePromptEntryId;delete s.activePromptEntryAppliedAt;s.viewfinderPromptUnlinked=false;save();const toggleProvider=()=>{const nai=$('#ql-provider').value!=='openai';$('#ql-openai-settings').hidden=nai;$('#ql-nai-settings').hidden=!nai;};$('#ql-provider').onchange=toggleProvider;toggleProvider();$('#ql-fast-provider').value=s.provider==='novelai-thirdparty'?'novelai-thirdparty':'novelai';$('#ql-fast-model').value=s.model||'gpt-image-1';$('#ql-fast-size').value=s.size||'1024x1024';$('#ql-fast-quality').value=s.quality||'medium';$('#ql-fast-nai-model').value=s.naiModel||'nai-diffusion-4-5-full';$('#ql-fast-nai-steps').value=s.naiSteps||28;$('#ql-fast-nai-scale').value=s.naiScale||5;$('#ql-fast-nai-cfg-rescale').value=s.naiCfgRescale||0;$('#ql-fast-nai-width').value=s.naiWidth||832;$('#ql-fast-nai-height').value=s.naiHeight||1216;$('#ql-fast-nai-size-preset').value=(s.naiWidth||832)+'x'+(s.naiHeight||1216);if(!$('#ql-fast-nai-size-preset').querySelector('option:checked'))$('#ql-fast-nai-size-preset').value='832x1216';$('#ql-fast-nai-sampler').value=s.naiSampler||'k_euler_ancestral';$('#ql-fast-nai-scheduler').value=s.naiScheduler||'karras';$('#ql-fast-nai-normalize').checked=s.naiNormalizeVibeStrengths!==false;$('#ql-fast-nai-variety').checked=!!s.naiVariety;qlPaintCheckState('ql-fast-nai-normalize','ql-fast-nai-normalize-state');qlPaintCheckState('ql-fast-nai-variety','ql-fast-nai-variety-state');$('#ql-fast-nai-quality').value=s.naiQualityMode||'standard';$('#ql-fast-nai-uc').value=String(s.naiUcPreset??3);$('#ql-fast-nai-seed').value=Number(s.naiSeed)>=0?String(s.naiSeed):'';const toggleFast=()=>{const nai=true;$('#ql-fast-openai').hidden=nai;$('#ql-fast-nai').hidden=!nai;syncFastControls();$('#ql-provider').value=$('#ql-fast-provider').value;toggleProvider();
// 切换官网/第三方：立刻全局生效（不需要先在取景区跑一次图才同步），处理方式和模型切换一致——直接写回设置并保存，而不是等下一次 read() 才同步。
const fsp=cfg(),newProvider=$('#ql-fast-provider').value==='novelai-thirdparty'?'novelai-thirdparty':'novelai';
if(fsp.provider!==newProvider){fsp.provider=newProvider;save();}
};$('#ql-fast-provider').onchange=toggleFast;toggleFast();
// Variety+ 仅 V3/V4/V4.5 支持，V5 不支持：切到 V5 时把开关禁用并视觉变灰（实际生成时也会再兜底一次，不管开关状态）。
const qlSyncVarietyAvailability=()=>{
 const isV5=/^nai-diffusion-5-/i.test($('#ql-fast-nai-model').value),cb=$('#ql-fast-nai-variety'),hint=$('#ql-fast-nai-variety-hint');
 if(cb)cb.disabled=isV5;
 if(hint)hint.classList.toggle('ql-muted-strong',isV5);
 qlPaintCheckState('ql-fast-nai-variety','ql-fast-nai-variety-state');
};
qlSyncVarietyAvailability();
qlBodyMangaBind();
qlOutfitRefBind();
$('#ql-fast-nai-normalize').onchange=()=>qlPaintCheckState('ql-fast-nai-normalize','ql-fast-nai-normalize-state');
$('#ql-fast-nai-variety').onchange=()=>qlPaintCheckState('ql-fast-nai-variety','ql-fast-nai-variety-state');
// 切换模型：立刻全局生效（不需要先跑一次生成才同步），并且步数/CFG/采样器/调度器/质量标签/UC 按模型分别记忆、自动切换（不含宽高尺寸）。
$('#ql-fast-nai-model').onchange=()=>{
 const s=cfg(),oldModel=String(s.naiModel||'nai-diffusion-4-5-full'),newModel=$('#ql-fast-nai-model').value;
 qlSyncVarietyAvailability();
 qlSyncBodyMangaAvailability();
 qlSyncOutfitRefAvailability();
 if(newModel===oldModel)return;
 qlSaveNaiModelParams(s,oldModel);
 s.naiModel=newModel;
 qlApplyNaiModelParams(s,newModel);
 // 切到 V5 后「独立配置」默认不使用 Vibe：V5 Full 本来就不支持 Vibe，V5 Curated 虽然支持但她习惯上都是手动关掉，
 // 不然每次切完模型都要再去把 Vibe 选成「不使用」。只动独立配置（activeVibeIndex），组合里绑定的 Vibe 不受影响。
 const switchedToV5=/^nai-diffusion-5-/i.test(newModel)&&!/^nai-diffusion-5-/i.test(oldModel);
 let vibeResetNote='';
 if(switchedToV5&&s.activeConfigMode==='separate'&&Number(s.activeVibeIndex)>=0){
  s.activeVibeIndex=-1;
  try{renderActiveVibes();}catch{}
  vibeResetNote='；独立配置里的 Vibe 已自动改回「不使用」';
 }
 save();
 status('已切换到 '+($('#ql-fast-nai-model').selectedOptions[0]?.textContent||newModel)+'，对应的步数 / CFG / 采样器等参数已自动套用'+vibeResetNote+'。');
};{const rows=$('#ql-viewfinder-vibe-rows');if(rows){rows.addEventListener('input',event=>{const input=event.target.closest('input[data-vs-pool]');if(!input)return;saveViewfinderVibeStrength(input.dataset.vsPool,input.value);const out=input.closest('.ql-vs-row')?.querySelector('strong');if(out)out.textContent=Number(input.value).toFixed(2);});rows.addEventListener('change',()=>renderViewfinderVibeStrength());}}$('#ql-viewfinder-vibe-reset')?.addEventListener('click',resetViewfinderVibeStrength);$('#ql-viewfinder-save-combo')?.addEventListener('click',qlSaveSeparateAsCombo);{const card=$('#ql-vibe-strength-card');if(card){
 card.querySelectorAll('[data-bench-mode]').forEach(b=>b.addEventListener('click',()=>qlBenchSetMode(b.dataset.benchMode)));
 card.addEventListener('toggle',()=>{if(card.open&&qlBench.mode==='b')renderVibeBench();else{const n=$('#ql-bench-note');if(n)n.textContent='';}});
 $('#ql-bench-base')?.addEventListener('change',event=>{qlBenchLoadBase(event.currentTarget.value);qlBenchStatus('');renderVibeBench();});
 $('#ql-bench-add')?.addEventListener('click',()=>{const id=$('#ql-bench-pool')?.value;if(!id){qlBenchStatus('Vibe 池里没有可添加的编码。');return;}if(qlBench.refs.length>=16){qlBenchStatus('NovelAI 单次最多 16 条参考。');return;}const p=(cfg().vibePool||[]).find(x=>x&&x.id===id);if(!p)return;qlBench.refs.push({poolId:p.id,strength:qlClamp01(p.strength??0.6),informationExtracted:qlClamp01(p.informationExtracted??1)});qlBenchStatus('');renderVibeBench();});
 const brows=$('#ql-bench-rows');if(brows){
  brows.addEventListener('input',event=>{const input=event.target.closest('input[data-bench-i]');if(!input)return;const r=qlBench.refs[Number(input.dataset.benchI)];if(!r)return;r.strength=qlClamp01(input.value);const out=input.closest('.ql-vs-row')?.querySelector('strong');if(out)out.textContent=r.strength.toFixed(2);});
  brows.addEventListener('click',event=>{const del=event.target.closest('[data-bench-del]');if(!del)return;qlBench.refs.splice(Number(del.dataset.benchDel),1);renderVibeBench();});
 }
 $('#ql-bench-use')?.addEventListener('change',event=>{qlBench.useDraft=event.currentTarget.checked;renderVibeBench();});
 $('#ql-bench-clear')?.addEventListener('click',()=>{qlBench.base='blank';qlBench.refs=[];qlBenchStatus('');renderVibeBench();});
 $('#ql-bench-save-group')?.addEventListener('click',qlBenchSaveGroup);
 $('#ql-bench-writeback')?.addEventListener('click',qlBenchWriteback);
 $('#ql-phone-diagnose')?.addEventListener('click',()=>{try{qlDiagnosePhonePhotos();}catch(e){qlAlert('诊断本身出错了：'+(e?.message||String(e)));}});
 $('#ql-phone-locate')?.addEventListener('click',()=>{try{qlArmPhoneLocate();}catch(e){qlAlert('定位模式启动失败：'+(e?.message||String(e)));}});
 $('#ql-phone-find-prefix')?.addEventListener('click',()=>{try{qlFindCustomPrefixRegexScripts();}catch(e){qlAlert('扫描正则列表出错了：'+(e?.message||String(e)));}});
 $('#ql-phone-class-watch')?.addEventListener('click',()=>{try{qlArmClassWatch();}catch(e){qlAlert('开启监控失败：'+(e?.message||String(e)));}});
 $('#ql-phone-class-watch-result')?.addEventListener('click',()=>{try{qlShowClassWatchLog();}catch(e){qlAlert('查看监控结果出错了：'+(e?.message||String(e)));}});
 $('#ql-settings-size')?.addEventListener('click',()=>{try{qlDiagnoseSettingsSize();}catch(e){qlAlert('诊断设置体积出错了：'+(e?.message||String(e)));}});
}}$('#ql-prompt').addEventListener('input',()=>{const settings=cfg();settings.prompt=$('#ql-prompt').value;if(String(settings.prompt||'').trim())settings.viewfinderPromptUnlinked=false;syncViewfinderAlbumTargets();save();});$('#ql-active-config-mode').onchange=()=>{const s=cfg();s.activeConfigMode=$('#ql-active-config-mode').value;if(s.activeConfigMode==='separate')s.activeComboIndex=-1;renderActiveConfigMode();renderActiveArtists();renderActiveVibes();renderViewfinderVibeStrength();save();qlUpdateFinalPreview();};$('#ql-active-preset').onchange=()=>{const c=cfg(),i=Number($('#ql-active-preset').value),combo=c.combinations[i];c.activeConfigMode='combo';c.activeComboIndex=i;c.activePresetIndex=combo?Number(combo.artistIndex??-1):-1;c.activeVibeIndex=combo?Number(combo.vibeIndex??-1):-1;renderActiveConfigMode();renderActiveArtists();renderActiveVibes();syncViewfinderNegativeFromActiveArtist();save();qlUpdateFinalPreview();};$('#ql-active-artist').onchange=()=>{const c=cfg();c.activeConfigMode='separate';c.activeComboIndex=-1;c.activePresetIndex=Number($('#ql-active-artist').value);renderActiveConfigMode();renderViewfinderVibeStrength();syncViewfinderNegativeFromActiveArtist();save();qlUpdateFinalPreview();};$('#ql-active-vibe').onchange=()=>{const c=cfg();c.activeConfigMode='separate';c.activeComboIndex=-1;c.activeVibeIndex=Number($('#ql-active-vibe').value);renderActiveConfigMode();renderViewfinderVibeStrength();save();qlUpdateFinalPreview();};$('#ql-apply-preset').onclick=()=>{const s=cfg();if(s.activeConfigMode==='separate'){s.activeComboIndex=-1;s.activePresetIndex=Number($('#ql-active-artist').value);s.activeVibeIndex=Number($('#ql-active-vibe').value);syncViewfinderNegativeFromActiveArtist();renderViewfinderVibeStrength();save();status('已应用独立配置：'+(s.presets[s.activePresetIndex]?.name||'不使用画师串')+' / '+(s.vibes[s.activeVibeIndex]?.name||'不使用 Vibe'));return;}const i=Number($('#ql-active-preset').value),c=s.combinations[i];if(!c){status('请先在配置中创建组合。');return;}s.activeComboIndex=i;s.activePresetIndex=Number(c.artistIndex??-1);s.activeVibeIndex=Number(c.vibeIndex??-1);syncViewfinderNegativeFromActiveArtist();save();renderActiveArtists();renderActiveVibes();status('已应用组合：'+c.name);};$('#ql-open-preset').onclick=()=>{root.querySelector('.ql-tab[data-page="library"]')?.click();root.querySelector('.ql-subtab[data-subpage="bindings"]')?.click();};const saveGlobalCombo=value=>{const index=Number(value);cfg().globalComboIndex=Number.isInteger(index)&&index>=0&&cfg().combinations[index]?index:-1;const selected=String(cfg().globalComboIndex);const legacy=$('#ql-global-combo'),display=$('#ql-global-combo-display');if(legacy)legacy.value=selected;if(display)display.value=selected;save();status('已保存全局通用预设：'+(cfg().combinations[cfg().globalComboIndex]?.name||'不使用预设'));};$('#ql-global-combo').onchange=()=>saveGlobalCombo($('#ql-global-combo').value);$('#ql-global-combo-display').onchange=()=>saveGlobalCombo($('#ql-global-combo-display').value);
  {const en=$('#ql-extra-neg');if(en)en.oninput=()=>{cfg().extraNegative=en.value;save();};}
  for(const [id,key,sizeKey,label] of [['sb','sbComboIndex','sbSize','状态栏'],['egg','eggComboIndex','eggSize','彩蛋'],['phone','phoneComboIndex','phoneSize','小手机']]){const cb=$('#ql-'+id+'-combo'),sz=$('#ql-'+id+'-size');if(cb)cb.onchange=()=>{const v=Number(cb.value);cfg()[key]=cfg().combinations[v]?v:-1;save();status('已保存'+label+'组合：'+(cfg().combinations[v]?.name||'跟随正文'));};if(sz)sz.onchange=()=>{cfg()[sizeKey]=sz.value||'';save();status('已保存'+label+'尺寸：'+(sz.value||'跟随正文'));};}
  {const to=$('#ql-timeout');if(to)to.onchange=()=>{cfg().requestTimeoutSec=Number(to.value);save();status('已保存生图超时：'+(Number(to.value)?to.value+' 秒':'不限制'));};}
  {const bs=$('#ql-body-size');if(bs)bs.onchange=()=>{cfg().bodySize=bs.value||'';save();status('已保存正文尺寸：'+(bs.value||'跟随取景区'));};}
  $('#ql-bind-character').onchange=()=>renderBindings();$('#ql-bind-save').onclick=()=>{const key=$('#ql-bind-character').value;if(!key){status('请先选择角色卡。');return;}const ch=getCharacterCards()[Number(key)],name=ch?.name||ch?.avatar||('角色 '+key),binding={characterKey:String(key),characterName:name,combinationIndex:Number($('#ql-bind-preset').value),sbComboIndex:Number($('#ql-bind-sb-combo').value),eggComboIndex:Number($('#ql-bind-egg-combo').value),phoneComboIndex:Number($('#ql-bind-phone-combo').value),bodySize:$('#ql-bind-body-size').value||'',sbSize:$('#ql-bind-sb-size').value||'',eggSize:$('#ql-bind-egg-size').value||'',phoneSize:$('#ql-bind-phone-size').value||'',updatedAt:Date.now()};const old=s.bindings.findIndex(x=>x.characterKey===binding.characterKey||x.characterName===name);if(old>=0)s.bindings[old]=binding;else s.bindings.push(binding);save();renderBindings();status('已保存角色卡绑定：'+name);};$('#ql-export-all-data').onclick=async ()=>{const s=cfg();if(!await qlConfirm('将导出拾帧完整数据，其中包含已保存的 API Key、影像缓存和 Vibe 编码。请勿把文件分享给他人。继续导出吗？'))return;const data=JSON.parse(JSON.stringify(s));delete data.vaultEndpoint;delete data.vaultToken;const backup={format:'shizhen-lite-full-backup',version:1,extension:'拾帧',exportedAt:new Date().toISOString(),data};downloadJson(backup,'shizhen-full-backup-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json');$('#ql-export-all-status').textContent='已发起完整数据导出；请在浏览器下载列表中查看文件。'};$('#ql-import-all-data').onclick=()=>$('#ql-import-all-file').click();$('#ql-import-all-file').onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{const backup=JSON.parse(await file.text());if(backup?.format!=='shizhen-lite-full-backup'||!backup.data||typeof backup.data!=='object'||Array.isArray(backup.data))throw new Error('文件不是有效的拾帧完整备份。');if(!await qlConfirm('确定导入这份拾帧备份并替换当前拾帧数据吗？当前数据会被覆盖，建议先导出一份备份。'))return;backup.data.vaultEndpoint=cfg().vaultEndpoint||'';backup.data.vaultToken=cfg().vaultToken||'';extension_settings[EXT]=backup.data;saveSettingsDebounced();$('#ql-export-all-status').textContent='拾帧备份已导入，正在刷新页面以应用数据。';location.reload();}catch(err){$('#ql-export-all-status').textContent='导入失败：'+(err?.message||String(err));}finally{e.target.value='';}}
;{
 const urlInput=$('#ql-vault-url'),tokenInput=$('#ql-vault-token'),msg=$('#ql-vault-status');
 urlInput.value=s.vaultEndpoint||'http://127.0.0.1:8765';tokenInput.value=s.vaultToken||'';
 const conn=()=>{const endpoint=String(urlInput.value||'').trim().replace(/\/+$/,'');const u=new URL(endpoint);if(u.protocol!=='http:'||!['127.0.0.1','localhost','::1','[::1]'].includes(u.hostname))throw new Error('只允许连接本机 127.0.0.1 / localhost');const token=String(tokenInput.value||'').trim();if(!token)throw new Error('请填写 App 显示的配对令牌');s.vaultEndpoint=endpoint;s.vaultToken=token;save();return{endpoint,token};};
 const fetchVault=async(url,opt={})=>{const controller=new AbortController();const timeoutMs=Number(opt.timeoutMs)||((opt.method==='PUT')?120000:60000);const request={...opt};delete request.timeoutMs;const timer=setTimeout(()=>controller.abort(),timeoutMs);try{return await fetch(url,{...request,signal:controller.signal});}catch(e){if(e&&e.name==='AbortError')throw new Error('请求超时：'+Math.round(timeoutMs/1000)+' 秒内未收到本地数据库响应（'+(request.method||'GET')+' '+new URL(url).pathname+'），请确认 App 在前台运行且手机未休眠');if(e instanceof TypeError||e?.message==='Failed to fetch')throw new Error('网络请求失败（'+(request.method||'GET')+' '+new URL(url).pathname+'）：'+(e.message||'Failed to fetch')+'。若测试连接成功，请重点检查该接口的 CORS / 私有网络预检，或确认 App 服务没有在同步中退出');throw e;}finally{clearTimeout(timer);}};
 const req=async(path,opt={})=>{const {endpoint,token}=conn();const res=await fetchVault(endpoint+path,{...opt,headers:{...(opt.headers||{}),Authorization:'Bearer '+token}});if(!res.ok){let e='HTTP '+res.status;try{e=(await res.json()).error||e;}catch{}throw new Error(e);}return res;};
 const uploadAsset=async(a,onRetry)=>{const path='/v1/assets',headers={'Content-Type':'application/octet-stream','X-Asset-Id':a.id,'X-Asset-Mime':a.mime,'X-Asset-Name':encodeURIComponent(a.filename)},put=()=>req(path,{method:'PUT',timeoutMs:120000,headers,body:a.bytes});let lastError;for(let attempt=0;attempt<3;attempt++){try{await put();return;}catch(error){lastError=error;if(!/网络请求失败|请求超时|Failed to fetch/i.test(error?.message||String(error)))throw error;onRetry(attempt+1);try{const check=await req(path,{headers:{'X-Asset-Id':a.id}});const bytes=await check.arrayBuffer();const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');if(hash===a.id)return;}catch(verifyError){lastError=error;}if(attempt<2)await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}}throw lastError||new Error('图片上传失败');};
 $('#ql-vault-test').onclick=async()=>{const b=$('#ql-vault-test');if(b.disabled)return;b.disabled=true;try{msg.textContent='正在检测本地数据库服务…';const {endpoint}=conn();const h=await fetchVault(endpoint+'/v1/health');if(!h.ok)throw new Error('数据库服务无响应（HTTP '+h.status+'）');const health=await h.json();if(!health.ok||health.service!=='shizhen-vault')throw new Error('响应的不是拾帧本地数据库服务');msg.textContent='服务已连接，正在验证配对令牌…';await req('/v1/assets');msg.textContent='正在检测 PUT 上传通道（不会保存测试文件）…';const probe=await req('/v1/diagnostic-upload',{method:'PUT',timeoutMs:15000,headers:{'Content-Type':'application/octet-stream','X-Asset-Mime':'application/octet-stream','X-Asset-Name':'shizhen-connection-probe.bin'},body:new Uint8Array([83,72,73,90,72,69,78,45,80,82,79,66,69])});const result=await probe.json();if(!result.ok||result.size!==13)throw new Error('PUT 通道返回异常：'+JSON.stringify(result));msg.textContent='PUT 正常，正在检测 POST 快照通道…';const postProbe=await req('/v1/diagnostic-snapshot',{method:'POST',timeoutMs:20000,headers:{'Content-Type':'application/json'},body:JSON.stringify({probe:'shizhen-post-check',time:Date.now()})});const postResult=await postProbe.json();if(!postResult.ok||postResult.bytes<=0)throw new Error('POST 通道返回异常：'+JSON.stringify(postResult));msg.textContent='连接成功：健康检查、配对令牌、PUT 上传及 POST 请求体通道均正常（测试数据未保存）。';}catch(e){msg.textContent='连接检测失败：'+(e.message||e)+'。请把这条完整提示发给我；它能区分 GET 正常但 PUT/CORS/请求体解析失败。';}finally{b.disabled=false;}};
 $('#ql-vault-push').onclick=async()=>{const b=$('#ql-vault-push');if(b.disabled)return;b.disabled=true;let stage='连接检查';try{conn();stage='读取拾帧设置并逐张提取、上传原图';msg.textContent='正在读取拾帧素材；图片将逐张提取并上传，不会一次性占用大量内存…';let uploadedCount=0;const built=await buildShizhenVaultSnapshot(cfg(),{characterCards:getCharacterCards(),onAsset:async a=>{const i=++uploadedCount;stage='上传素材 '+i+'（'+a.filename+'，'+Math.round(a.size/1024)+' KB）';msg.textContent='已上传 '+i+' 张图片，正在处理素材：'+a.filename+'…';await uploadAsset(a,attempt=>{msg.textContent='第 '+i+' 张图片上传响应异常，正在校验数据库并进行第 '+attempt+' 次恢复尝试…';});}});stage='提交拾帧设置索引';msg.textContent='正在提交拾帧设置索引…';const snapshotPayload=JSON.stringify({format:built.manifest.format,version:built.manifest.version,manifest:built.manifest,snapshot:built.snapshot});const snapshotBody=new TextEncoder().encode(snapshotPayload);if(!snapshotBody.byteLength)throw new Error('拾帧设置索引序列化结果为空，已阻止提交');let snapshotSaved=false,lastSnapshotError=null;for(let attempt=0;attempt<3&&!snapshotSaved;attempt++){try{await req('/v1/snapshot',{method:'POST',timeoutMs:180000,headers:{'Content-Type':'application/json'},body:snapshotBody});snapshotSaved=true;}catch(error){lastSnapshotError=error;if(!/网络请求失败|请求超时|Failed to fetch/i.test(error?.message||String(error)))throw error;msg.textContent='快照提交响应中断，正在检查 App 是否已保存（'+(attempt+1)+'/3）…';try{const existing=await(await req('/v1/snapshot',{timeoutMs:60000})).json();const expectedIds=(built.manifest.assets||[]).map(item=>item.id).sort().join(',');const actualIds=(existing.manifest?.assets||[]).map(item=>item.id).sort().join(',');if(existing.format==='shizhen-plugin-vault'&&JSON.stringify(existing.snapshot)===JSON.stringify(built.snapshot)&&expectedIds===actualIds){snapshotSaved=true;break;}}catch(verifyError){lastSnapshotError=error;}if(!snapshotSaved&&attempt<2)await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)));}}if(!snapshotSaved)throw new Error('提交快照索引失败，已尝试检查并重试 3 次。图片文件可能已在 App 本地保存；请先运行“连接检测”确认 POST 通道，不要重新上传全部图片。最后错误：'+(lastSnapshotError?.message||'未知网络错误'));msg.textContent='同步完成：'+built.manifest.assetCount+' 个素材文件，设置快照 '+Math.round(built.manifest.snapshotBytes/1024)+' KB。';}catch(e){msg.textContent='同步失败（'+stage+'）：'+(e.message||e);}finally{b.disabled=false;}};
 $('#ql-vault-pull').onclick=async()=>{if(!await qlConfirm('从本地数据库恢复并替换当前拾帧数据？酒馆其他内容不会被修改。建议先同步当前数据。'))return;const b=$('#ql-vault-pull');b.disabled=true;try{msg.textContent='读取数据库快照…';const p=await(await req('/v1/snapshot')).json();if(p.format!=='shizhen-plugin-vault'||p.version!==1||!p.snapshot||!p.manifest)throw new Error('快照格式无效');const sourceCharacters=Array.isArray(p.manifest.characters)?p.manifest.characters:[];
let targetCharacters=getCharacterCards();
const importedCardAvatars=new Map(),characterMatches=new Map();
const findCharacterIndex=async source=>{
 const avatar=String(source.avatar||'').trim(),name=String(source.name||'').trim();
 let matches=avatar?targetCharacters.map((card,index)=>({card,index})).filter(x=>String(x.card?.avatar||'').trim()===avatar):[];
 if(matches.length!==1&&name)matches=targetCharacters.map((card,index)=>({card,index})).filter(x=>String(x.card?.name||'').trim()===name);
 if(matches.length!==1)return null;
 if(source.cardAssetId){
  const targetAvatar=String(matches[0].card?.avatar||'').trim();
  if(!targetAvatar)return null;
  try{
   const response=await fetch('/characters/'+encodeURIComponent(targetAvatar));
   if(!response.ok)return null;
   const bytes=await response.arrayBuffer();
   const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
   if(hash!==source.cardAssetId)return null;
  }catch{return null;}
 }
 return matches[0].index;
};
for(const source of sourceCharacters)characterMatches.set(Number(source.sourceIndex),await findCharacterIndex(source));
const missingCards=sourceCharacters.filter(source=>source.linked&&source.cardAssetId&&characterMatches.get(Number(source.sourceIndex))==null);
let importMissingCards=false;
if(missingCards.length)importMissingCards=await qlConfirm('目标酒馆缺少 '+missingCards.length+' 张拾帧关联角色卡：'+missingCards.map(x=>x.name||x.avatar).join('、')+'。是否导入原始 PNG 角色卡？导入会新增角色卡，不会覆盖现有卡片，也不会导入聊天记录或酒馆全局世界书。');
const setPointer=(root,pointer,value)=>{
 const parts=String(pointer||'').split('/').slice(1).map(part=>part.replace(/~1/g,'/').replace(/~0/g,'~'));
 if(!parts.length)return;
 let parent=root;
 for(const part of parts.slice(0,-1)){if(parent==null)return;parent=parent[part];}
 if(parent!=null)parent[parts[parts.length-1]]=value;
};
const legacyAssetPaths=new Map(),list=p.manifest.assets||[];
for(let i=0;i<list.length;i++){
 const a=list[i];
 msg.textContent='恢复素材 '+(i+1)+'/'+list.length+'…';
 const buf=await(await req('/v1/assets/'+a.id)).arrayBuffer();
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',buf))].map(x=>x.toString(16).padStart(2,'0')).join('');
 if(hash!==(a.sha256||a.id))throw new Error('素材校验失败：'+a.filename);
 const refs=Array.isArray(a.references)?a.references:[];
 const pointerRefs=refs.filter(ref=>ref&&typeof ref==='object'&&typeof ref.pointer==='string');
 if(!pointerRefs.length){
  const bytes=new Uint8Array(buf);let bin='';
  for(let n=0;n<bytes.length;n+=32768)bin+=String.fromCharCode(...bytes.subarray(n,n+32768));
  const data='data:'+(a.mime||'image/png')+';base64,'+btoa(bin);
  const can=['image/png','image/jpeg','image/webp','image/gif','image/bmp'].includes(String(a.mime).toLowerCase());
  legacyAssetPaths.set(a.id,can?await persistImageToTavern(data,'vault-'+a.id.slice(0,18)):data);
  continue;
 }
 const bytes=new Uint8Array(buf);
 let bin='',base64='';
 const needBase64=pointerRefs.some(ref=>ref.mode==='data-url'||ref.mode==='raw-base64'||ref.mode==='tavern-path')||pointerRefs.some(ref=>ref.mode==='character-card'&&importMissingCards);
 if(needBase64){for(let n=0;n<bytes.length;n+=32768)bin+=String.fromCharCode(...bytes.subarray(n,n+32768));base64=btoa(bin);}
 const mime=a.mime||'image/png',dataUrl=base64?'data:'+mime+';base64,'+base64:'';
 let restoredPath='';
 for(const ref of pointerRefs){
  if(ref.mode==='character-card'){
   if(!importMissingCards)continue;
   const sourceIndex=Number(ref.pointer.split('/').pop()),source=sourceCharacters.find(item=>Number(item.sourceIndex)===sourceIndex&&item.cardAssetId===a.id);
   if(!source||importedCardAvatars.has(Number(source.sourceIndex)))continue;
   msg.textContent='导入关联角色卡：'+(source.name||source.avatar);
   const blob=new Blob([bytes],{type:mime}),form=new FormData();
   form.append('avatar',blob,source.avatar||('shizhen-character-'+source.sourceIndex+'.png'));
   form.append('file_type','png');
   const response=await fetch('/api/characters/import',{method:'POST',headers:getRequestHeaders({omitContentType:true}),body:form});
   if(!response.ok)throw new Error('导入角色卡失败（'+(source.name||source.avatar)+'，HTTP '+response.status+'）');
   const result=await response.json();
   if(!result?.file_name)throw new Error('酒馆没有返回新角色卡文件名：'+(source.name||source.avatar));
   const filename=String(result.file_name);
   importedCardAvatars.set(Number(source.sourceIndex),filename.toLowerCase().endsWith('.png')?filename:filename+'.png');
   continue;
  }
  let restoredValue='';
  if(ref.mode==='data-url')restoredValue=dataUrl;
  else if(ref.mode==='raw-base64')restoredValue=base64;
  else if(ref.mode==='tavern-path'){
   if(!restoredPath){
    const can=['image/png','image/jpeg','image/webp','image/gif','image/bmp'].includes(String(mime).toLowerCase());
    restoredPath=can?await persistImageToTavern(dataUrl,'vault-'+a.id.slice(0,18)):dataUrl;
   }
   restoredValue=restoredPath;
  }else continue;
  setPointer(p.snapshot,ref.pointer,restoredValue);
 }
}
if(legacyAssetPaths.size){
 const reviveLegacy=v=>{
  if(typeof v==='string'&&v.startsWith('shizhen-asset://')){
   const id=v.slice(16);
   if(!legacyAssetPaths.has(id))throw new Error('缺少图片资源：'+id);
   return legacyAssetPaths.get(id);
  }
  if(Array.isArray(v))return v.map(reviveLegacy);
  if(v&&typeof v==='object'){
   const restoredFileIcon=typeof v.url==='string'&&v.url.startsWith('shizhen-asset://')&&v.server===true;
   for(const key of Object.keys(v))v[key]=reviveLegacy(v[key]);
   if(restoredFileIcon){v.server=false;v.path='';v.fallback='restored';}
  }
  return v;
 };
 p.snapshot=reviveLegacy(p.snapshot);
}
const restored=p.snapshot;
if(importedCardAvatars.size){
 const refreshed=await fetch('/api/characters/all',{method:'POST',headers:{'Content-Type':'application/json',...getRequestHeaders(window.token)},body:'{}'});
 if(!refreshed.ok)throw new Error('角色卡已导入，但刷新酒馆角色列表失败（HTTP '+refreshed.status+'），请刷新酒馆后重新恢复拾帧设置');
 targetCharacters=await refreshed.json();
}
if(sourceCharacters.length){
 const characterMap=new Map();
 for(const source of sourceCharacters){
  const sourceIndex=Number(source.sourceIndex);
  if(!Number.isInteger(sourceIndex)||sourceIndex<0)continue;
  const importedAvatar=importedCardAvatars.get(sourceIndex);
  if(importedAvatar){
   const matches=targetCharacters.map((card,index)=>({card,index})).filter(x=>String(x.card?.avatar||'').trim()===importedAvatar);
   characterMap.set(sourceIndex,matches.length===1?matches[0].index:null);
  }else characterMap.set(sourceIndex,characterMatches.get(sourceIndex)??null);
 }
 const remapObject=value=>{
  if(Array.isArray(value)){value.forEach(remapObject);return;}
  if(!value||typeof value!=='object')return;
  for(const key of Object.keys(value)){
   const raw=value[key];
   if((key==='characterKey'||key==='albumCharacterKey')&&/^\d+$/.test(String(raw??''))&&characterMap.has(Number(raw))){
    const mapped=characterMap.get(Number(raw));
    if(mapped===null){
     if(key==='characterKey'){
      value._vaultUnmatchedCharacterKey=String(raw);value.characterKey='';
      if(Object.prototype.hasOwnProperty.call(value,'combinationIndex')||Object.prototype.hasOwnProperty.call(value,'sbComboIndex')||Object.prototype.hasOwnProperty.call(value,'eggComboIndex')||Object.prototype.hasOwnProperty.call(value,'phoneComboIndex')){
       value._vaultUnmatchedCharacterName=String(value.characterName||'');value.characterName='';
      }
     }else{
      value._vaultUnmatchedAlbumKey=String(raw);
      value.albumCharacterKey=String(value.albumCharacterName||('unmatched-character-'+raw));
     }
    }else value[key]=String(mapped);
   }else remapObject(raw);
  }
 };
 remapObject(restored);
 for(const key of ['albumNames','albumCovers']){
  const source=restored[key];
  if(!source||typeof source!=='object'||Array.isArray(source))continue;
  const next={};
  for(const [oldKey,value] of Object.entries(source)){
   if(/^\d+$/.test(oldKey)&&characterMap.has(Number(oldKey))){
    const mapped=characterMap.get(Number(oldKey));
    next[mapped===null?'unmatched-character-'+oldKey:String(mapped)]=value;
   }else next[oldKey]=value;
  }
  restored[key]=next;
 }
}restored.vaultEndpoint=s.vaultEndpoint||urlInput.value.trim();restored.vaultToken=s.vaultToken||tokenInput.value.trim();extension_settings[EXT]=restored;saveSettingsDebounced();msg.textContent='恢复完成，正在重新加载…';location.reload();}catch(e){msg.textContent='恢复失败：'+(e.message||e);}finally{b.disabled=false;}};
}
// 「拉取 App 里已标记的照片」：和上面「从本地数据库恢复」完全不同的操作——
// 不覆盖当前任何数据，只把 App 里用户勾选标记过(record.pendingPushBack===true)的
// 底片/角色相册照片追加合并进来，按 record.uid 去重（已存在的直接跳过，不重复导入）。
// 角色相册分组字段 albumCharacterKey 本质是"保存那一刻角色卡列表里的下标"，
// App 和当前酒馆的角色卡顺序/数量很可能对不上，继续带着这个下标会撞到当前酒馆里
// 完全不相关的另一张角色卡，重现"相册全部混在一起"的那个根因 bug；
// 这里统一清掉 albumCharacterKey、只保留 albumCharacterName 文本，
// 相册分组逻辑本来就有"按名字兜底"的分支，安全地退化成按名字归类。
$('#ql-vault-pull-selected').onclick=async()=>{
 const b=$('#ql-vault-pull-selected');if(b.disabled)return;b.disabled=true;
 try{
  conn();
  msg.textContent='读取数据库快照，查找已标记待推回的照片…';
  const p=await(await req('/v1/snapshot')).json();
  if(p.format!=='shizhen-plugin-vault'||p.version!==1||!p.snapshot||!p.manifest)throw new Error('快照格式无效');
  const incoming=(Array.isArray(p.snapshot.records)?p.snapshot.records:[]).filter(r=>r&&r.pendingPushBack);
  if(!incoming.length){msg.textContent='没有在 App 里标记任何待推回的照片。';return;}
  const existingUids=new Set((cfg().records||[]).map(r=>r?.uid).filter(Boolean));
  const toImport=incoming.filter(r=>!(r.uid&&existingUids.has(r.uid)));
  const skipped=incoming.length-toImport.length;
  if(!toImport.length){msg.textContent='已标记的 '+incoming.length+' 张照片插件里都已经有了，无需重复拉取。';return;}
  const mimeById=new Map((p.manifest.assets||[]).map(a=>[a.id,a.mime||'image/png']));
  const assetCache=new Map();
  const resolveAsset=async id=>{
   if(assetCache.has(id))return assetCache.get(id);
   const buf=await(await req('/v1/assets/'+id)).arrayBuffer();
   const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',buf))].map(x=>x.toString(16).padStart(2,'0')).join('');
   if(hash!==id)throw new Error('素材校验失败：'+id);
   const mime=mimeById.get(id)||'image/png';
   const bytes=new Uint8Array(buf);let bin='';for(let n=0;n<bytes.length;n+=32768)bin+=String.fromCharCode(...bytes.subarray(n,n+32768));
   const dataUrl='data:'+mime+';base64,'+btoa(bin);
   const can=['image/png','image/jpeg','image/webp','image/gif','image/bmp'].includes(String(mime).toLowerCase());
   // 尽量落盘成酒馆文件路径，不往 cfg() 里塞大段 base64，避免重蹈"拾帧设置越滚越大"的覆辙。
   const value=can?await persistImageToTavern(dataUrl,'vault-selected-'+id.slice(0,18)):dataUrl;
   assetCache.set(id,value);return value;
  };
  const reviveRecord=async value=>{
   if(typeof value==='string'){
    const m=value.match(/^shizhen-asset:\/\/([a-f0-9]{64})$/i);
    return m?await resolveAsset(m[1]):value;
   }
   if(Array.isArray(value)){const out=[];for(const item of value)out.push(await reviveRecord(item));return out;}
   if(value&&typeof value==='object'){const out={};for(const key of Object.keys(value))out[key]=await reviveRecord(value[key]);return out;}
   return value;
  };
  let imported=0;
  for(let i=0;i<toImport.length;i++){
   msg.textContent='正在拉取第 '+(i+1)+'/'+toImport.length+' 张标记的照片…';
   const record=await reviveRecord(toImport[i]);
   delete record.pendingPushBack;
   delete record.albumCharacterKey;
   qlUidOf(record);
   (cfg().records||(cfg().records=[])).push(record);
   imported++;
  }
  save();
  try{renderLibrary();history();}catch(renderError){console.warn('[拾帧] 刷新底片/相册列表失败，可手动切换页签刷新',renderError);}
  msg.textContent='已拉取 '+imported+' 张标记的照片'+(skipped?'（另有 '+skipped+' 张插件里已存在，已跳过）':'')+'。';
 }catch(e){msg.textContent='拉取标记照片失败：'+(e.message||e);}
 finally{b.disabled=false;}
};
qlBindVibeArea();qlBindWorkshop();{const nr=$('#ql-name-replace');if(nr){nr.value=qlNameReplaceMode();nr.onchange=()=>{const c=cfg();c.nameReplaceEnabled=nr.value!=='off';if(nr.value!=='off')c.nameReplaceMode=nr.value;save();};}}try{renderActivePresets();renderActiveVibes();renderActiveArtists();renderActiveConfigMode();renderBindings();history();renderLibrary();qlVibeShrinkThumbs();}catch(error){console.error('[拾帧 Lite] 初始化列表失败',error);status('列表初始化失败：'+(error?.message||String(error))+'。其他按钮仍可使用，请检查控制台。')}try{renderWorkLibrary();}catch(error){console.error('[拾帧 Lite] 作品库初始化失败',error);}$('#ql-migrate-toggle').onclick=()=>{const panel=$('#ql-migrate-panel');panel.hidden=!panel.hidden;$('#ql-migrate-toggle').setAttribute('aria-expanded',String(!panel.hidden));$('#ql-migrate-toggle').textContent=panel.hidden?'一键迁移画师串':'收起迁移';if(!panel.hidden){$('#ql-migrate-preview').textContent='正在扫描智绘姬与柏宝绘设置，只提取画师串…';panel.scrollIntoView({behavior:'smooth',block:'nearest'});scanChatu8Settings();}};$('#ql-migrate-scan').onclick=scanChatu8Settings;$('#ql-migrate-file-btn').onclick=()=>$('#ql-migrate-file').click();$('#ql-migrate-file').onchange=e=>{const f=e.target.files?.[0];if(f)readMigrationFile(f);};$('#ql-migrate-import').onclick=importChatu8Candidate;
$('#ql-save-nai').onclick=()=>{cfg().naiApiKey=$('#ql-nai-key').value.trim();save();status('NAI 官网 Key 已保存。');};$('#ql-save-nai-third').onclick=()=>{cfg().naiThirdEndpoint=$('#ql-nai-third-endpoint').value.trim().replace(/\/$/,'');cfg().naiThirdKey=$('#ql-nai-third-key').value.trim();save();status('NAI 第三方连接设置已保存。');};
// 第三方 NAI Key 列表：之前只有一个 naiThirdEndpoint/naiThirdKey，想换个服务商/账号就得手动覆盖，
// 换回去还得再翻聊天记录找回原来的 Key。现在额外存一份 naiThirdProfiles 列表（名字+地址+Key），
// 下拉选一个就直接把 naiThirdEndpoint/naiThirdKey 换成对应的，生成逻辑那边完全不用改。
function renderNaiThirdProfiles(selectId){
 const select=$('#ql-nai-third-profile');if(!select)return;
 const profiles=Array.isArray(cfg().naiThirdProfiles)?cfg().naiThirdProfiles:(cfg().naiThirdProfiles=[]);
 const want=selectId!==undefined?selectId:select.value;
 select.innerHTML='<option value="">（不使用列表，手动填写下面）</option>'+profiles.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name||'未命名')+'</option>').join('');
 select.value=profiles.some(p=>p.id===want)?want:'';
}
$('#ql-nai-third-profile')?.addEventListener('change',()=>{
 const select=$('#ql-nai-third-profile');const id=select?.value;if(!id)return;
 const profile=(cfg().naiThirdProfiles||[]).find(p=>p.id===id);if(!profile)return;
 $('#ql-nai-third-endpoint').value=profile.endpoint||'';
 $('#ql-nai-third-key').value=profile.key||'';
 cfg().naiThirdEndpoint=profile.endpoint||'';cfg().naiThirdKey=profile.key||'';save();
 status('已切换到 Key「'+profile.name+'」。');
});
$('#ql-nai-third-profile-add')?.addEventListener('click',()=>{
 const endpoint=$('#ql-nai-third-endpoint').value.trim().replace(/\/$/,''),key=$('#ql-nai-third-key').value.trim();
 if(!endpoint||!key){status('请先把第三方 API 地址和 Key 填好，再存为新 Key。');return;}
 const input=window.prompt('给这个第三方 Key 起个名字（方便以后切换）：','Key '+((cfg().naiThirdProfiles||[]).length+1));
 if(input===null)return;
 const name=input.trim()||('Key '+((cfg().naiThirdProfiles||[]).length+1));
 const profiles=Array.isArray(cfg().naiThirdProfiles)?cfg().naiThirdProfiles:(cfg().naiThirdProfiles=[]);
 const id=qlUid();profiles.push({id,name,endpoint,key});
 cfg().naiThirdEndpoint=endpoint;cfg().naiThirdKey=key;save();
 renderNaiThirdProfiles(id);
 status('已存为新 Key「'+name+'」，并已切换为当前使用。');
});
$('#ql-nai-third-profile-delete')?.addEventListener('click',async()=>{
 const select=$('#ql-nai-third-profile');const id=select?.value;
 if(!id){status('请先在上面选一个要删除的 Key。');return;}
 const profiles=cfg().naiThirdProfiles||[];const profile=profiles.find(p=>p.id===id);if(!profile)return;
 if(!await qlConfirm('删除保存的第三方 Key「'+profile.name+'」？只是从这个列表里移除，不影响当前正在使用的地址和 Key（如果现在没有换成别的）。'))return;
 cfg().naiThirdProfiles=profiles.filter(p=>p.id!==id);save();
 renderNaiThirdProfiles('');
 status('已删除 Key「'+profile.name+'」。');
});
renderNaiThirdProfiles();
// 偏好·NAI 官网账号信息：到期时间/剩余 Anlas 点数/V4-V5 这类新模型的免费生成额度（usage，接口没有再
// 细分到具体某个模型版本，统一叫"额度"展示）。
// 注意：api.novelai.net/user/subscription 不允许网页直接跨域访问，浏览器里 fetch 会被拦成
// "Failed to fetch"。但这同一个账号接口在 image.novelai.net（就是生图用的那个域名，本来就对
// 第三方网页放开跨域）下也能查到，所以改成请求 image.novelai.net/user/subscription，不用再经过
// 酒馆后端转发，也不需要额外在酒馆本体里重复填一遍 Key。
function qlNaiTierLabel(tier){return {0:'Paper（免费）',1:'Tablet',2:'Scroll',3:'Opus'}[Number(tier)]||('未知档位 '+tier);}
function qlFormatDuration(sec){
 sec=Math.max(0,Math.round(Number(sec)||0));
 if(!sec)return '随时';
 const h=Math.floor(sec/3600),m=Math.floor((sec%3600)/60),s=sec%60;
 const parts=[];if(h)parts.push(h+'小时');if(m)parts.push(m+'分钟');if(!h&&!m)parts.push(s+'秒');
 return parts.join('');
}
async function qlFetchNaiSubscription(){
 const c=cfg();
 if(c.provider==='novelai-thirdparty')throw new Error('第三方 NAI 兼容服务一般不提供官网账号信息查询，该功能仅支持 NovelAI 官网模式。');
 const key=String(c.naiApiKey||'').trim();
 if(!key)throw new Error('请先在上方填写并保存 NovelAI 官网 Key。');
 const res=await fetch('https://image.novelai.net/user/subscription',{headers:{Authorization:'Bearer '+key}});
 if(!res.ok){
  const text=await res.text().catch(()=>'');
  if(res.status===401)throw new Error('Key 无效或已过期（HTTP 401），请重新填写并保存 NovelAI 官网 Key。');
  throw new Error('查询失败（HTTP '+res.status+'）'+(text?('：'+text.slice(0,200)):''));
 }
 return res.json();
}
function qlRenderNaiSubscription(data){
 const steps=data?.trainingStepsLeft||{},fixed=Number(steps.fixedTrainingStepsLeft)||0,purchased=Number(steps.purchasedTrainingSteps)||0;
 const usage=data?.usage||null;
 const expires=Number(data?.expiresAt)?new Date(Number(data.expiresAt)*1000).toLocaleString():'无到期时间';
 const lines=[
  '档位：'+esc(qlNaiTierLabel(data?.tier))+(data?.active?'（生效中）':'（未生效）'),
  '到期时间：'+esc(expires),
  '剩余点数（Anlas）：'+(fixed+purchased)+'（固定 '+fixed+' + 购买 '+purchased+'）',
 ];
 if(usage){
  lines.push('免费生成额度（V5 等新模型用，按百分比回满）：'+Number(usage.percent||0)+'%'+(Number(usage.purchasedPercent)?'（另有购买加成 '+Number(usage.purchasedPercent)+'%）':'')+(usage.isNegative?'（当前不可用）':'')+'，距下一次 +1% 还需 '+esc(qlFormatDuration(usage.timeUntilNextPercent)));
 }
 return lines.map(l=>'<div>'+l+'</div>').join('');
}
$('#ql-nai-sub-check').onclick=async()=>{
 const out=$('#ql-nai-sub-info');if(!out)return;
 out.textContent='正在查询…';
 try{const data=await qlFetchNaiSubscription();out.innerHTML=qlRenderNaiSubscription(data);}
 catch(err){out.textContent='查询失败：'+(err?.message||String(err));}
};
{const modeSel=$('#ql-llm-tag-mode'),customBox=$('#ql-llm-tag-custom-box');
 const syncLlmTagMode=()=>{if(customBox)customBox.hidden=modeSel.value!=='custom';};
 if(modeSel){modeSel.value=s.llmTagMode==='custom'?'custom':'main';syncLlmTagMode();modeSel.onchange=syncLlmTagMode;}
 if($('#ql-llm-tag-url'))$('#ql-llm-tag-url').value=s.llmTagApiUrl||'';
 if($('#ql-llm-tag-key'))$('#ql-llm-tag-key').value=s.llmTagApiKey||'';
 if($('#ql-llm-tag-model'))$('#ql-llm-tag-model').value=s.llmTagModel||'';
 if($('#ql-llm-tag-temp'))$('#ql-llm-tag-temp').value=s.llmTagTemperature??1;
 if($('#ql-llm-tag-sys'))$('#ql-llm-tag-sys').value=s.llmTagSystemPrompt||'';
 if($('#ql-llm-tag-wi-on'))$('#ql-llm-tag-wi-on').checked=s.llmTagUseWorldInfo!==false;
 $('#ql-llm-tag-save')?.addEventListener('click',()=>{
  const c=cfg();
  c.llmTagMode=modeSel?.value==='custom'?'custom':'main';
  c.llmTagApiUrl=String($('#ql-llm-tag-url')?.value||'').trim().replace(/\/$/,'');
  c.llmTagApiKey=String($('#ql-llm-tag-key')?.value||'').trim();
  c.llmTagModel=String($('#ql-llm-tag-model')?.value||'').trim();
  c.llmTagTemperature=Number($('#ql-llm-tag-temp')?.value)||1;
  c.llmTagSystemPrompt=String($('#ql-llm-tag-sys')?.value||'');
  c.llmTagUseWorldInfo=$('#ql-llm-tag-wi-on')?.checked!==false;
  // 世界书排除名单从picker里的勾选框读：整本框没勾→记整本；整本框有勾但某条目没勾→记那一条。
  const excludedWorlds=[],excludedKeys=[];
  document.querySelectorAll('#ql-llm-tag-wi-entries .ql-llm-tag-wi-book-cb').forEach(cb=>{if(!cb.checked)excludedWorlds.push(cb.dataset.world);});
  document.querySelectorAll('#ql-llm-tag-wi-entries .ql-llm-tag-wi-entry-cb').forEach(cb=>{
   const w=cb.dataset.world;
   if(excludedWorlds.includes(w))return; // 整本已排除，条目级不用重复记
   if(!cb.checked)excludedKeys.push(w+'::'+cb.dataset.uid);
  });
  c.llmTagWiExcludedWorlds=excludedWorlds;
  c.llmTagWiExcludedEntryKeys=excludedKeys;
  {const presetCbs=[...document.querySelectorAll('#ql-llm-tag-preset-entries .ql-llm-tag-preset-cb')];if(presetCbs.length)c.llmTagPresetIds=presetCbs.filter(cb=>cb.checked).map(cb=>cb.dataset.id);}
  save();
  const status2=$('#ql-llm-tag-settings-status');if(status2)status2.textContent='已保存。当前使用：'+(c.llmTagMode==='custom'?'独立配置':'跟随酒馆主API')+'；世界书参考：'+(c.llmTagUseWorldInfo?'开启':'关闭')+'。';
 });
 $('#ql-llm-tag-wi-refresh')?.addEventListener('click',qlRenderWorldInfoPicker);
 $('#ql-llm-tag-preset-refresh')?.addEventListener('click',qlRenderPresetPicker);
 $('#ql-llm-tag-convert')?.addEventListener('click',qlConvertZhToTag);
 $('#ql-llm-tag-fetch-models')?.addEventListener('click',qlFetchLlmTagModels);
}
const legacySave=$('#ql-save');if(legacySave)legacySave.onclick=()=>{read();status('兼容设置已保存。');};$('#ql-chat-album-style').value=s.chatAlbumStyle||'follow';applyChatAlbumStyleToAll($('#ql-chat-album-style').value);$('#ql-chat-album-style-save').onclick=()=>{const style=$('#ql-chat-album-style').value;cfg().chatAlbumStyle=style;save();applyChatAlbumStyleToAll(style);$('#ql-chat-album-style-status').textContent='已应用影像风格。';};$('#ql-download-format').value=s.downloadFormat||'png';$('#ql-png-download-save').onclick=()=>{const format=$('#ql-download-format').value;cfg().downloadFormat=format;save();$('#ql-png-download-status').textContent='已保存：下载格式为 '+format.toUpperCase()+'。'+(format==='jpg'?'JPG 会重新编码图像。':'PNG 将保留原始文件及元数据。');};$('#ql-theme-preset').value=s.themePreset==='custom'?'custom':(['sage','lavender','oat','ink'].includes(s.themePreset)?s.themePreset:'mist');cfg().themePreset=$('#ql-theme-preset').value;$('#ql-theme-color').value=/^#[0-9a-f]{6}$/i.test(String(s.themeColor||''))?s.themeColor:'#9aaec2';$('#ql-theme-color-value').textContent=$('#ql-theme-color').value.toUpperCase();applyTheme($('#ql-theme-preset').value,$('#ql-theme-color').value);$('#ql-theme-color').oninput=()=>{$('#ql-theme-color-value').textContent=$('#ql-theme-color').value.toUpperCase();};$('#ql-theme-reset').onclick=()=>{$('#ql-theme-preset').value='mist';cfg().themePreset='mist';delete cfg().themeCss;save();applyTheme('mist',$('#ql-theme-color').value);$('#ql-theme-status').textContent='已恢复默认配色。';};$('#ql-theme-apply').onclick=()=>{$('#ql-theme-preset').value='custom';const preset='custom',color=$('#ql-theme-color').value;cfg().themePreset=preset;cfg().themeColor=color;delete cfg().themeCss;save();applyTheme(preset,color);$('#ql-theme-status').textContent=preset==='custom'?'已应用自选浅色主题。':'已应用拾帧独立配色。';};const syncHsl=()=>{const [h,sat,l]=qlHexToHsl($('#ql-theme-color').value);$('#ql-hsl-h').value=h;$('#ql-hsl-s').value=sat;$('#ql-hsl-l').value=Math.max(15,Math.min(85,l));};syncHsl();
const hslPreview=()=>{const hex=qlHslToHex(Number($('#ql-hsl-h').value),Number($('#ql-hsl-s').value),Number($('#ql-hsl-l').value));$('#ql-theme-color').value=hex;$('#ql-theme-color-value').textContent=hex.toUpperCase();applyTheme('custom',hex);$('#ql-theme-status').textContent='正在预览，点击“应用配色”后保存。';};
['h','s','l'].forEach(k=>{$('#ql-hsl-'+k).oninput=hslPreview;});
$('#ql-theme-color').addEventListener('input',syncHsl);
const tintLabel=()=>{$('#ql-ui-tint-value').textContent=$('#ql-ui-tint').value+'%';};
$('#ql-ui-tint').value=String(Math.max(0,Math.min(24,Number(cfg().uiTint??8))));tintLabel();
$('#ql-ui-tint').oninput=()=>{cfg().uiTint=Number($('#ql-ui-tint').value);tintLabel();save();applyUiStyle();};
qlRenderStyleOptions();$('#ql-ui-style').onchange=()=>{cfg().uiStyle=$('#ql-ui-style').value;save();applyUiStyle();};
{const csStatus=t=>{$('#ql-cs-status').textContent=t;};
 const loadPick=()=>{const item=qlCustomStyles().find(x=>x.id===$('#ql-cs-pick').value);$('#ql-cs-name').value=item?item.name||'':'';$('#ql-cs-css').value=item?item.css:'';};
 $('#ql-cs-pick').onchange=loadPick;
 $('#ql-cs-skeleton').onclick=async ()=>{const box=$('#ql-cs-css');if(box.value.trim()&&!await qlConfirm('用骨架替换当前文本框里的内容？'))return;box.value=QL_CUSTOM_SKELETON;csStatus('已插入骨架，修改后点“保存并应用”。');};
 $('#ql-cs-save').onclick=()=>{
  const name=$('#ql-cs-name').value.trim()||'自定义风格',css=$('#ql-cs-css').value;
  if(!css.trim()){csStatus('CSS 不能为空，可先点“插入骨架”。');return;}
  const list=cfg().customStyles;let item=list.find(x=>x.id===$('#ql-cs-pick').value);
  if(item){item.name=name;item.css=css;item.updatedAt=Date.now();}
  else{item={id:'cs'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),name,css,updatedAt:Date.now()};list.push(item);}
  cfg().uiStyle='custom:'+item.id;save();qlRenderStyleOptions();$('#ql-cs-pick').value=item.id;applyUiStyle();csStatus('已保存并应用「'+name+'」。');
 };
 $('#ql-cs-delete').onclick=async ()=>{
  const id=$('#ql-cs-pick').value;const item=qlCustomStyles().find(x=>x.id===id);if(!item){csStatus('请先在上方选择一个已保存的风格。');return;}
  if(!await qlConfirm('删除风格「'+(item.name||'')+'」？'))return;
  cfg().customStyles=cfg().customStyles.filter(x=>x.id!==id);if(cfg().uiStyle==='custom:'+id)cfg().uiStyle='default';
  save();qlRenderStyleOptions();$('#ql-cs-pick').value='';loadPick();applyUiStyle();csStatus('已删除。');
 };
 $('#ql-cs-export').onclick=()=>{
  const name=$('#ql-cs-name').value.trim()||'自定义风格',css=$('#ql-cs-css').value;
  if(!css.trim()){csStatus('没有可导出的内容。');return;}
  downloadJson({format:'shizhen-style-v1',name,css},'shizhen-style-'+name.replace(/[^\w一-龥-]+/g,'_')+'.json');csStatus('已导出。');
 };
 $('#ql-cs-export-ai').onclick=()=>{
  const name=$('#ql-cs-name').value.trim()||'自定义风格';let css=$('#ql-cs-css').value.trim();
  const head=QL_CUSTOM_SKELETON.slice(0,QL_CUSTOM_SKELETON.indexOf('*/')+3);
  if(!css)css=QL_CUSTOM_SKELETON;
  else if(!css.includes('AI 协作说明'))css=head+'\n/* ===== 当前风格 CSS（请在此基础上按用户要求修改）===== */\n'+css+'\n';
  const blob=new Blob([css],{type:'text/css;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='shizhen-style-for-ai-'+name.replace(/[^\w一-龥-]+/g,'_')+'.css';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
  csStatus('已导出带说明的 CSS 文件：把它直接丢给 AI 并说明想要的风格，AI 返回的 CSS 粘贴回这里即可。');
 };
 $('#ql-cs-import').onclick=()=>$('#ql-cs-file').click();
 $('#ql-cs-file').onchange=async()=>{
  const file=$('#ql-cs-file').files?.[0];$('#ql-cs-file').value='';if(!file)return;
  try{
   const text=await file.text();let name=file.name.replace(/\.[^.]+$/,''),css=text;
   if(/\.json$/i.test(file.name)||text.trim().startsWith('{')){const data=JSON.parse(text);if(typeof data.css!=='string')throw new Error('JSON 里没有 css 字段');name=String(data.name||name);css=data.css;}
   $('#ql-cs-pick').value='';$('#ql-cs-name').value=name;$('#ql-cs-css').value=css;csStatus('已导入到编辑框，确认后点“保存并应用”。');
  }catch(error){csStatus('导入失败：'+(error.message||error));}
 };
}{const caStatus=t=>{$('#ql-ca-status').textContent=t;};
 const loadPick=()=>{const item=qlCustomAlbumStyles().find(x=>x.id===$('#ql-ca-pick').value);$('#ql-ca-name').value=item?item.name||'':'';$('#ql-ca-css').value=item?item.css:'';};
 qlRenderAlbumStyleOptions();applyChatAlbumStyleToAll(cfg().chatAlbumStyle||'follow');
 $('#ql-ca-pick').onchange=loadPick;
 $('#ql-ca-skeleton').onclick=async ()=>{const box=$('#ql-ca-css');if(box.value.trim()&&!await qlConfirm('用骨架替换当前文本框里的内容？'))return;box.value=QL_ALBUM_SKELETON;caStatus('已插入骨架，修改后点“保存并应用”。');};
 $('#ql-ca-save').onclick=()=>{
  const name=$('#ql-ca-name').value.trim()||'自定义影像',css=$('#ql-ca-css').value;
  if(!css.trim()){caStatus('CSS 不能为空，可先点“插入骨架”。');return;}
  const list=cfg().customAlbumStyles;let item=list.find(x=>x.id===$('#ql-ca-pick').value);
  if(item){item.name=name;item.css=css;item.updatedAt=Date.now();}
  else{item={id:'ca'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),name,css,updatedAt:Date.now()};list.push(item);}
  cfg().chatAlbumStyle='custom:'+item.id;save();qlRenderAlbumStyleOptions();$('#ql-ca-pick').value=item.id;applyChatAlbumStyleToAll(cfg().chatAlbumStyle);caStatus('已保存并应用「'+name+'」。');
 };
 $('#ql-ca-delete').onclick=async ()=>{
  const id=$('#ql-ca-pick').value;const item=qlCustomAlbumStyles().find(x=>x.id===id);if(!item){caStatus('请先在上方选择一个已保存的影像风格。');return;}
  if(!await qlConfirm('删除影像风格「'+(item.name||'')+'」？'))return;
  cfg().customAlbumStyles=cfg().customAlbumStyles.filter(x=>x.id!==id);if(cfg().chatAlbumStyle==='custom:'+id)cfg().chatAlbumStyle='follow';
  save();qlRenderAlbumStyleOptions();$('#ql-ca-pick').value='';loadPick();applyChatAlbumStyleToAll(cfg().chatAlbumStyle||'follow');caStatus('已删除。');
 };
 $('#ql-ca-export').onclick=()=>{
  const name=$('#ql-ca-name').value.trim()||'自定义影像',css=$('#ql-ca-css').value;
  if(!css.trim()){caStatus('没有可导出的内容。');return;}
  downloadJson({format:'shizhen-album-style-v1',name,css},'shizhen-album-style-'+name.replace(/[^\w一-龥-]+/g,'_')+'.json');caStatus('已导出。');
 };
 $('#ql-ca-export-ai').onclick=()=>{
  const name=$('#ql-ca-name').value.trim()||'自定义影像';let css=$('#ql-ca-css').value.trim();
  const head=QL_ALBUM_SKELETON.slice(0,QL_ALBUM_SKELETON.indexOf('*/')+3);
  if(!css)css=QL_ALBUM_SKELETON;
  else if(!css.includes('AI 协作说明'))css=head+'\n/* ===== 当前影像风格 CSS（请在此基础上按用户要求修改）===== */\n'+css+'\n';
  const blob=new Blob([css],{type:'text/css;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='shizhen-album-style-for-ai-'+name.replace(/[^\w一-龥-]+/g,'_')+'.css';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
  caStatus('已导出带说明的 CSS 文件：把它直接丢给 AI 并说明想要的影像风格，AI 返回的 CSS 粘贴回这里即可。');
 };
 $('#ql-ca-import').onclick=()=>$('#ql-ca-file').click();
 $('#ql-ca-file').onchange=async()=>{
  const file=$('#ql-ca-file').files?.[0];$('#ql-ca-file').value='';if(!file)return;
  try{
   const text=await file.text();let name=file.name.replace(/\.[^.]+$/,''),css=text;
   if(/\.json$/i.test(file.name)||text.trim().startsWith('{')){const data=JSON.parse(text);if(typeof data.css!=='string')throw new Error('JSON 里没有 css 字段');name=String(data.name||name);css=data.css;}
   $('#ql-ca-pick').value='';$('#ql-ca-name').value=name;$('#ql-ca-css').value=css;caStatus('已导入到编辑框，确认后点“保存并应用”。');
  }catch(error){caStatus('导入失败：'+(error.message||error));}
 };
}$('#ql-theme-preset').onchange=()=>{$('#ql-theme-status').textContent='点击“应用配色”后生效，配色仅作用于拾帧。';};
{let timer=null;const refresh=()=>{clearTimeout(timer);timer=setTimeout(()=>renderViewfinderRoles(),350);};let lastPrompt=$('#ql-prompt')?.value;$('#ql-prompt')?.addEventListener('input',()=>{lastPrompt=$('#ql-prompt').value;refresh();});setInterval(()=>{const now=$('#ql-prompt')?.value;if(now!==undefined&&now!==lastPrompt){lastPrompt=now;refresh();}},1000);$('#ql-final-prompt-copy')?.addEventListener('click',async()=>{const text=$('#ql-final-prompt-text')?.textContent||'';try{await navigator.clipboard.writeText(text);status('已复制最终提交的提示词。');}catch{const area=document.createElement('textarea');area.value=text;document.body.append(area);area.select();document.execCommand('copy');area.remove();status('已复制最终提交的提示词。');}});}
$('#ql-role-add').onclick=()=>{cfg().viewfinderRoles.push({appearance:'',libraryIndex:-1,userAdded:true});save();renderViewfinderRoles();};
$('#ql-generate').onclick=async()=>{
 if(cfg().enabled===false){status('拾帧已停用；请先在偏好设置中重新启用插件。');return;}
 if(busy)return;
 // 生成前直接读取当前可见输入框，避免移动端输入法尚未触发 input 保存时丢失角色外貌词。
 const roleInputs=[...document.querySelectorAll('#ql-viewfinder-roles [data-role-appearance]')];
 for(const input of roleInputs){const index=Number(input.dataset.roleAppearance);if(Number.isInteger(index)&&cfg().viewfinderRoles[index])cfg().viewfinderRoles[index].appearance=String(input.value||'');}
 save();
 try{read();}catch(error){status('读取生图参数失败：'+(error?.message||String(error)));return;}const conf=cfg();
 if(!await qlGuardMissingNames(conf.prompt.trim(),getContext()))return;
 if(conf.provider==='novelai'&&!conf.naiApiKey){status('请在接口设置中填写 NovelAI 官网 Key。');return;}if(conf.provider==='novelai-thirdparty'&&(!conf.naiThirdEndpoint||!conf.naiThirdKey)){status('请填写 NAI 第三方接口地址和 Key。');return;}
 busy=true;$('#ql-generate').disabled=true;$('#ql-generate').classList.add('is-generating');{const ind=$('#ql-gen-indicator');if(ind){ind.hidden=false;ind.textContent='正在生图…';}}$('#ql-result').replaceChildren(qlGenLoader());status('正在请求生图接口……');
 try{
  const activeCombo=conf.activeConfigMode!=='separate'&&Number(conf.activeComboIndex)>=0?conf.combinations[Number(conf.activeComboIndex)]:null;const activePresetIndex=activeCombo?Number(activeCombo.artistIndex??-1):Number(conf.activePresetIndex??-1);const activeVibeIndex=activeCombo?Number(activeCombo.vibeIndex??-1):Number(conf.activeVibeIndex??-1);const activeVibe=qlBenchDraftVibe()||(activeVibeIndex>=0?qlApplyVibeStrengthOverride(conf.vibes[activeVibeIndex],activeCombo,conf):null);const activePreset=activePresetIndex>=0?conf.presets[activePresetIndex]:null;qlReconcileRoles(conf.prompt);const qlVfNr=qlVfApplyNames(conf.prompt.trim());const finalPrompt=qlVfNr?qlVfNr.finalPrompt(activePreset?.positive):qlComposeViewfinderPrompt(activePreset?.positive,conf.prompt.trim(),conf.viewfinderRoles);const structuredPrompt=qlVfNr?qlVfNr.structured(activePreset?.positive):qlBuildStructuredViewfinderPrompt(activePreset?.positive,conf.prompt.trim(),conf.viewfinderRoles);const useStructuredNai=(conf.provider==='novelai'||conf.provider==='novelai-thirdparty')&&/^nai-diffusion-(?:4(?:-|$)|5-)/i.test(String(conf.naiModel||''))&&structuredPrompt.characters.length>0;const baseNegative=String(conf.negative||'').trim(),presetNegative=String(activePreset?.negative||'').trim();const genericNegative=qlVfNr?qlVfNr.negative:qlVfGenericNegative(conf.prompt.trim(),conf.viewfinderRoles);const finalNegative=qlMergeWords([baseNegative,...(presetNegative&&presetNegative!==baseNegative?[presetNegative]:[])].filter(Boolean).join(', '),genericNegative,'back');if(!finalPrompt.trim()){status('请填写正向提示词，或选择包含正向提示词的预设。');return;}const normalizePromptEntry=value=>String(value||'').trim().replace(/[\s,，、/／|;；·]+/gu,' ').toLowerCase();const normalizedBasePrompt=normalizePromptEntry(conf.prompt);const selectedPrompt=conf.viewfinderPromptUnlinked?null:(conf.prompts||[]).find(item=>item&&item.id&&item.id===conf.activePromptEntryId);const matchedPrompt=conf.viewfinderPromptUnlinked?null:(normalizedBasePrompt?(conf.prompts||[]).find(item=>item&&normalizePromptEntry(item.promptEn||item.prompt||'')===normalizedBasePrompt):null);const promptEntryId=selectedPrompt?.id||matchedPrompt?.id||null;const requestPrompt=useStructuredNai?structuredPrompt.basePrompt:finalPrompt;const url=await requestImage(requestPrompt,finalNegative,activeVibe,useStructuredNai?structuredPrompt:null,null,'','',qlOutfitRefState);const storedUrl=await persistImageToTavern(url,'manual-'+Date.now());
  const img=document.createElement('img');img.alt='拾帧生成结果';img.dataset.qlStoredSrc=storedUrl;img.src=url;$('#ql-result').replaceChildren(img);
  try{qlTrimRecords(conf);}catch{}
  conf.records.unshift({at:Date.now(),source:'viewfinder',collection:'cache',prompt:finalPrompt,naiPromptData:useStructuredNai?{basePrompt:structuredPrompt.basePrompt,characters:structuredPrompt.characters.map(x=>({key:x.key,prompt:x.prompt}))}:null,basePrompt:conf.prompt.trim(),negative:qlWithExtraNeg(finalNegative,conf),provider:conf.provider,model:conf.provider!=='openai'?conf.naiModel:conf.model,size:conf.provider!=='openai'?(conf.naiWidth+'x'+conf.naiHeight):conf.size,quality:conf.quality,dataUrl:storedUrl,preset:activePreset?{name:activePreset.name||'',index:activePresetIndex,source:activePreset.source||'local'}:null,vibe:activeVibe?{name:activeVibe.name||'',entries:(activeVibe.entries||[]).map(entry=>({name:entry.name||'',strength:entry.strength??0.6}))}:null,
   // 由提示词库应用的提示词生成的图，默认先进「底片」；只有点收藏才归入对应的提示词图集（见 toggleViewfinderFavorite）。
   pendingPromptEntryId:promptEntryId,sourcePromptEntryAppliedAt:conf.activePromptEntryAppliedAt||null,promptGalleryExcludedIds:conf.viewfinderPromptUnlinked?(conf.prompts||[]).map(item=>String(item?.id||'')).filter(Boolean):[]});
  save();history();renderLibrary();status('生成完成。记录已保存在酒馆扩展设置中。');
 }catch(e){console.error('[拾帧 Lite] 生图失败',e);status(/^(已取消|请求超时)/.test(String(e?.message||''))?String(e.message):'生成失败：'+(e?.message||String(e))+'。请检查接口地址、Key、模型名和网络连接。')}
 finally{busy=false;$('#ql-generate').disabled=false;$('#ql-generate').classList.remove('is-generating');{const ind=$('#ql-gen-indicator');if(ind)ind.hidden=true;}$('#ql-result')?.querySelectorAll('.ql-gen-loader').forEach(x=>x.remove());}
}
$('#ql-prompt-source').onchange=()=>{$('#ql-prompt-source-note').hidden=$('#ql-prompt-source').value!=='other';};
$('#ql-prompt-category').onchange=()=>{$('#ql-prompt-category-custom').hidden=$('#ql-prompt-category').value!=='自定义';};
$('#ql-preset-batch-toggle').onclick=()=>{presetBatchMode=!presetBatchMode;selectedPresets.clear();$('#ql-preset-batch-toggle').textContent=presetBatchMode?'退出批量编辑':'批量编辑';renderLibrary();};
 $('#ql-preset-select-all').onclick=()=>{selectedPresets.clear();cfg().presets.forEach((_,i)=>selectedPresets.add(i));renderLibrary();};$('#ql-preset-clear-all').onclick=()=>{selectedPresets.clear();renderLibrary();};
$('#ql-preset-export').onclick=()=>{const items=[...selectedPresets].sort((a,b)=>a-b).map(i=>cfg().presets[i]).filter(Boolean);if(!items.length){status('请先勾选要导出的画师串。');return;}downloadJson(items,'shizhen-artist-presets.json');};
$('#ql-preset-bulk-delete').onclick=async ()=>{const indexes=[...selectedPresets].filter(i=>cfg().presets[i]);if(!indexes.length){status('请先勾选要删除的画师串。');return;}if(!await qlConfirm('确定删除选中的 '+indexes.length+' 条画师串？'))return;const removed=indexes.sort((a,b)=>b-a);for(const i of removed){if(Number(cfg().activePresetIndex)===i)cfg().activePresetIndex=-1;else if(Number(cfg().activePresetIndex)>i)cfg().activePresetIndex=Number(cfg().activePresetIndex)-1;for(const binding of cfg().bindings){if(Number(binding.presetIndex)===i)binding.presetIndex=-1;else if(Number(binding.presetIndex)>i)binding.presetIndex=Number(binding.presetIndex)-1;}}cfg().presets=removed.reduce((arr,i)=>{arr.splice(i,1);return arr;},cfg().presets.slice());selectedPresets.clear();save();renderLibrary();renderActivePresets();renderBindings();status('已删除所选画师串。');};
$('#ql-prompt-add').onclick=()=>{qlSetPromptSourceFields('original','');delete $('#ql-prompt-save').dataset.edit;$('#ql-prompt-save').textContent='保存提示词';$('#ql-prompt-name').value='';$('#ql-library-prompt-zh').value='';$('#ql-library-prompt-en').value='';$('#ql-library-image-preview').dataset.image='';$('#ql-library-image-preview').innerHTML='<span class="ql-muted">尚未添加预览图</span>';$('#ql-library-image-file').value='';$('#ql-prompt-editor').hidden=false;$('#ql-prompt-add').hidden=true;$('#ql-prompt-editor').scrollIntoView({behavior:'smooth',block:'start'});};$('#ql-prompt-cancel').onclick=()=>{delete $('#ql-prompt-save').dataset.edit;$('#ql-prompt-save').textContent='保存提示词';$('#ql-prompt-editor').hidden=true;$('#ql-prompt-add').hidden=false;};$('#ql-prompt-filter').onchange=()=>renderLibrary();
$('#ql-library-edit-mode').onclick=()=>{libraryEditMode=!libraryEditMode;$('#ql-library-edit-mode').textContent=libraryEditMode?'退出编辑模式':'编辑模式';$('#ql-library-edit-hint').textContent=libraryEditMode?'勾选要处理的条目，再使用批量删除。':'提示词可按分类筛选；开启编辑模式后可多选并批量删除。';renderLibrary();};

$('#ql-prompt-bulk-delete').onclick=async ()=>{const indexes=[...selectedPrompts].filter(i=>cfg().prompts[i]);if(!indexes.length){status('请先选择要删除的提示词。');return;}if(!await qlConfirm('确定批量删除选中的 '+indexes.length+' 条提示词？'))return;cfg().prompts=indexes.sort((a,b)=>b-a).reduce((arr,i)=>{arr.splice(i,1);return arr;},cfg().prompts.slice());selectedPrompts.clear();save();renderLibrary();status('已批量删除提示词。');};
$('#ql-character-export').onclick=()=>{const indexes=[...selectedCharacters].filter(i=>cfg().characters[i]);if(!indexes.length){status('请先开启编辑模式并选择要导出的角色。');return;}downloadJson(indexes.map(i=>cfg().characters[i]).filter(Boolean),'shizhen-characters.json');};
$('#ql-character-bulk-delete').onclick=async ()=>{const indexes=[...new Set([...selectedCharacters].filter(i=>cfg().characters[i]))].sort((a,b)=>a-b);if(!indexes.length){status('请先选择要删除的角色。');return;}if(!await qlConfirm('确定批量删除选中的 '+indexes.length+' 个角色词条？'))return;for(const role of cfg().viewfinderRoles||[]){const selected=Number(role.libraryIndex);if(indexes.includes(selected))role.libraryIndex=-1;else role.libraryIndex-=indexes.filter(i=>i<selected).length;}cfg().characters=indexes.slice().sort((a,b)=>b-a).reduce((arr,i)=>{arr.splice(i,1);return arr;},cfg().characters.slice());selectedCharacters.clear();save();renderLibrary();status('已批量删除角色词条。');};
// ===== 作品库 UI =====
// 作品库筛选显示名：内部仍用原始作品 Tag 区分，界面命中映射时只显示中文标题。
function qlWorkDisplayName(work){
 const tag=String(work||'（未分类）').trim();
 const custom=cfg().workDisplayNames||{};
 const customHit=custom[qlNormName(tag)];
 if(customHit)return customHit;
 const names={
  'tennis_no_oujisama':'网球王子',
  'haikyuu!!':'排球少年!!',
  'haikyuu':'排球少年!!',
  'kuroko no basuke':'黑子的篮球',
  'kuroko no basket':'黑子的篮球',
  'jujutsu kaisen':'咒术回战',
  'jujutsu kaisen 0':'咒术回战 0',
  'yumeiro patissiere':'梦色蛋糕师',
  'yumeiro pâtissière':'梦色蛋糕师',
  'blue_lock':'蓝色监狱',
  'blue lock':'蓝色监狱'
 };
 const key=tag.toLowerCase();
 return names[key]||names[key.replace(/_/g,' ')]||tag;
}
function renderWorkLibrary(){
 const s=cfg();if(!Array.isArray(s.workLibrary))s.workLibrary=[];
 s.workLibrary=s.workLibrary.filter(e=>e&&typeof e==='object'); // 防坏数据：有空/非对象条目混进来就直接丢掉，不然下面一读 e.work 就整页崩掉
 const list=$('#ql-wl-list'),filterSel=$('#ql-wl-filter');if(!list||!filterSel)return;
 const works=[...new Set(s.workLibrary.map(e=>e.work||'（未分类）'))].sort();
 const prior=filterSel.value;
 filterSel.innerHTML='<option value="">全部作品</option>'+works.map(w=>'<option value="'+esc(w)+'">'+esc(qlWorkDisplayName(w))+' · '+s.workLibrary.filter(e=>(e.work||'（未分类）')===w).length+' 条</option>').join('');
 if(works.includes(prior))filterSel.value=prior;
 const filterValue=filterSel.value;
 const renameInput=$('#ql-wl-rename');if(renameInput)renameInput.value=filterValue?qlWorkDisplayName(filterValue):'';
 const searchInput=$('#ql-wl-search'),searchRaw=searchInput?searchInput.value.trim():'',searchKey=qlNormName(searchRaw);
 let rows=s.workLibrary.map((e,i)=>({e,i})).filter(({e})=>!filterValue||(e.work||'（未分类）')===filterValue);
 if(searchKey)rows=rows.filter(({e})=>qlNormName(e.name).includes(searchKey)||qlNormName(e.canonical).includes(searchKey)||qlNormName(e.work).includes(searchKey)||qlNormName(qlWorkDisplayName(e.work)).includes(searchKey));
 list.innerHTML=rows.map(({e,i})=>'<div class="ql-record ql-library-record"><div class="ql-character-role-heading"><strong>'+esc(e.name)+'</strong><small>'+esc(e.canonical)+'</small></div><div class="ql-row"><button class="menu_button" data-wl-copy="'+i+'">复制</button><button class="menu_button" data-wl-delete="'+i+'">删除</button></div></div>').join('')||'<p class="ql-muted">'+(s.workLibrary.length?(searchKey?'没搜到匹配的条目。':'这个作品筛选下没有条目。'):'作品库还是空的，先导入一份角色清单。')+'</p>';
 list.querySelectorAll('[data-wl-copy]').forEach(btn=>btn.onclick=async()=>{const i=Number(btn.dataset.wlCopy);const item=cfg().workLibrary[i];if(!item)return;const raw=String(item.canonical||'');const text=/^1\.2::[\s\S]*::$/.test(raw)?raw:'1.2::'+raw+'::';try{await navigator.clipboard.writeText(text);status('已复制：'+text);}catch(error){status('复制失败：'+(error?.message||String(error)));}});
 list.querySelectorAll('[data-wl-delete]').forEach(btn=>btn.onclick=async()=>{const i=Number(btn.dataset.wlDelete);const item=cfg().workLibrary[i];if(!item)return;if(!await qlConfirm('删除词条「'+(item.name||'')+'」？'))return;cfg().workLibrary.splice(i,1);save();renderWorkLibrary();});
}
$('#ql-wl-import-text-btn').onclick=()=>{
 const text=$('#ql-wl-import-text').value;
 const entries=qlParseWorkLibraryText(text);
 if(!entries.length){$('#ql-wl-import-status').textContent='没有解析到有效条目，检查一下格式是否是「中文名=英文名(作品名)」。';return;}
 const r=qlWorkLibraryImport(entries);
 $('#ql-wl-import-status').textContent='导入完成：新增 '+r.added+' 条'+(r.skipped?'，跳过 '+r.skipped+' 条重复':'')+'。';
 $('#ql-wl-import-text').value='';
 renderWorkLibrary();
};
$('#ql-wl-import-file-btn').onclick=()=>$('#ql-wl-import-file').click();
$('#ql-wl-import-file').onchange=async e=>{
 const file=e.target.files?.[0];if(!file)return;
 try{
  const text=await file.text();
  const entries=/\.json$/i.test(file.name)?qlParseWorkLibraryJson(text):qlParseWorkLibraryText(text);
  if(!entries.length)throw new Error('文件里没有解析到有效条目');
  const r=qlWorkLibraryImport(entries);
  $('#ql-wl-import-status').textContent='导入完成：新增 '+r.added+' 条'+(r.skipped?'，跳过 '+r.skipped+' 条重复':'')+'。';
  renderWorkLibrary();
 }catch(err){$('#ql-wl-import-status').textContent='导入失败：'+(err?.message||String(err));}
 $('#ql-wl-import-file').value='';
};
$('#ql-wl-filter').onchange=()=>renderWorkLibrary();
$('#ql-wl-search').oninput=()=>renderWorkLibrary();
$('#ql-wl-search-clear').onclick=()=>{$('#ql-wl-search').value='';renderWorkLibrary();};
$('#ql-wl-rename-save').onclick=()=>{
 const work=$('#ql-wl-filter').value,name=$('#ql-wl-rename').value.trim();
 if(!work){$('#ql-wl-import-status').textContent='先在上面选一个具体作品，再改中文名。';return;}
 const s=cfg();if(!s.workDisplayNames||typeof s.workDisplayNames!=='object')s.workDisplayNames={};
 if(name)s.workDisplayNames[qlNormName(work)]=name;else delete s.workDisplayNames[qlNormName(work)];
 save();renderWorkLibrary();
 $('#ql-wl-import-status').textContent=name?'已把「'+work+'」的显示名改成「'+name+'」。':'已清空这个作品的自定义中文名，恢复显示原文。';
};
$('#ql-wl-export').onclick=()=>{
 const s=cfg(),work=$('#ql-wl-filter').value;
 const entries=(s.workLibrary||[]).filter(e=>!work||(e.work||'（未分类）')===work).map(({name,canonical,work})=>({name,canonical,work}));
 if(!entries.length){$('#ql-wl-import-status').textContent='没有可导出的条目。';return;}
 downloadJson({entries},'shizhen-worklibrary'+(work?'-'+work:'')+'.json');
};
$('#ql-wl-delete-work').onclick=async()=>{
 const work=$('#ql-wl-filter').value;
 if(!work){$('#ql-wl-import-status').textContent='先在上面选一个具体作品，再删除整个作品。';return;}
 const n=cfg().workLibrary.filter(e=>(e.work||'（未分类）')===work).length;
 if(!n)return;
 if(!await qlConfirm('删除「'+work+'」整个作品的 '+n+' 条词条？'))return;
 cfg().workLibrary=cfg().workLibrary.filter(e=>(e.work||'（未分类）')!==work);
 save();renderWorkLibrary();
};
$('#ql-library-image-file').onchange=e=>{const file=e.target.files?.[0];if(!file)return;if(!file.type.startsWith('image/')){status('请选择图片文件。');return;}const reader=new FileReader();reader.onload=()=>{const preview=$('#ql-library-image-preview');preview.dataset.image=String(reader.result||'');preview.innerHTML=preview.dataset.image?'<img src="'+esc(preview.dataset.image)+'" alt="提示词预览图">':'<span class="ql-muted">尚未添加预览图</span>';};reader.readAsDataURL(file);};
const qlPromptImagePreview=$('#ql-library-image-preview');qlPromptImagePreview?.addEventListener('click',()=>{if(!qlPromptImagePreview.dataset.image)$('#ql-library-image-file').click();});qlPromptImagePreview?.addEventListener('keydown',e=>{if(!qlPromptImagePreview.dataset.image&&(e.key==='Enter'||e.key===' ')){e.preventDefault();$('#ql-library-image-file').click();}});
$('#ql-library-image-clear').onclick=()=>{const preview=$('#ql-library-image-preview');preview.dataset.image='';preview.innerHTML='<span class="ql-muted">尚未添加预览图</span>';$('#ql-library-image-file').value='';};
$('#ql-library-prompt-copy').onclick=async()=>{const field=$('#ql-library-prompt-en');const button=$('#ql-library-prompt-copy');const value=field?.value||'';if(!value.trim()){status('画面提示词为空，暂时没有内容可复制。');return;}try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);}else{const area=document.createElement('textarea');area.value=value;area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();const ok=document.execCommand('copy');area.remove();if(!ok)throw new Error('浏览器未允许复制');}button.classList.add('is-copied');button.title='已复制画面提示词';button.setAttribute('aria-label','已复制画面提示词');status('已复制画面提示词。');setTimeout(()=>{button.classList.remove('is-copied');button.title='复制画面提示词';button.setAttribute('aria-label','复制画面提示词');},1300);}catch(error){status('复制失败：请长按画面提示词手动复制。');}};
$('#ql-prompt-save').onclick=async()=>{const name=$('#ql-prompt-name').value.trim(),promptZh=$('#ql-library-prompt-zh').value.trim(),promptEn=$('#ql-library-prompt-en').value.trim();if(!name||(!promptZh&&!promptEn)){status('请填写名称，并至少填写中文或英文提示词。');return;}const selectedCategory=$('#ql-prompt-category').value;const customCategory=$('#ql-prompt-category-custom').value.trim();const category=selectedCategory==='自定义'?(customCategory||'其他'):selectedCategory;const edit=$('#ql-prompt-save').dataset.edit;const existing=edit!==undefined?cfg().prompts[Number(edit)]:null;
 let image=$('#ql-library-image-preview')?.dataset.image||'';
 // 新存/改过的预览图先缩小再转存成酒馆服务器文件，不再把原图 base64 焊死在设置里（2026-12-26 瘦身）。
 if(/^data:image\//i.test(image)){const saveBtn=$('#ql-prompt-save');const oldLabel=saveBtn.textContent;saveBtn.disabled=true;saveBtn.textContent='正在保存预览图…';try{image=await persistImageToTavern(await qlThumbFromSrc(image),'prompt-'+(existing?.id||Date.now()));}catch(error){console.warn('[拾帧] 提示词预览图转存失败，先按原图保存。',error);}finally{saveBtn.disabled=false;saveBtn.textContent=oldLabel;}}
 const item={...(existing||{}),id:existing?.id||('prompt-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,9)),name,category,promptZh,promptEn,image,source:$('#ql-prompt-source')?.value==='other'?'other':'original',sourceNote:$('#ql-prompt-source')?.value==='other'?String($('#ql-prompt-source-note')?.value||'').trim():'',updatedAt:Date.now()};if(edit!==undefined){cfg().prompts[Number(edit)]={...cfg().prompts[Number(edit)],...item};delete $('#ql-prompt-save').dataset.edit;$('#ql-prompt-save').textContent='保存提示词';}else cfg().prompts.unshift(item);cfg().prompts=cfg().prompts.slice(0,200);save();$('#ql-prompt-editor').hidden=true;$('#ql-prompt-add').hidden=false;$('#ql-prompt-name').value='';$('#ql-library-prompt-zh').value='';$('#ql-library-prompt-en').value='';$('#ql-library-image-preview').dataset.image='';$('#ql-library-image-preview').innerHTML='<span class="ql-muted">尚未添加预览图</span>';$('#ql-library-image-file').value='';qlSetPromptSourceFields('original','');delete $('#ql-prompt-save').dataset.edit;$('#ql-prompt-save').textContent='保存提示词';renderLibrary();status('提示词已保存。');};
$('#ql-character-card').onchange=()=>{if($('#ql-character-save').dataset.edit!==undefined)return;activeCharacterCardKey=$('#ql-character-card').value||'';characterLibraryStarted=false;$('#ql-character-editor').hidden=true;$('#ql-character-name').readOnly=false;renderLibrary();$('#ql-character-status').textContent=activeCharacterCardKey==='__user__'?'已选择用户外貌，点击「开始编辑」查看外貌词。':activeCharacterCardKey?'已选择角色卡，点击「开始编辑」查看词条。':'请选择一张角色卡或「用户外貌」。';};
let qlLastTry=null;
$('#ql-try-save').onclick=async()=>{
 const t=qlLastTry,st=$('#ql-try-status');if(!t)return;if(t.saved){st.textContent='这张已经存过了。';return;}
 try{
  const c=cfg(),stored=await persistImageToTavern(t.url,'try-'+Date.now());
  c.records.unshift({at:Date.now(),source:'wordbank-try',collection:'cache',prompt:t.resolved.prompt,basePrompt:'('+(t.name||'试画角色')+':1.2)'+(t.scene?', '+t.scene:''),negative:qlWithExtraNeg(t.resolved.negative||'',c),provider:c.provider,model:c.provider!=='openai'?c.naiModel:c.model,size:t.size|| (c.provider!=='openai'?(c.naiWidth+'x'+c.naiHeight):c.size),dataUrl:stored,preset:null,vibe:t.resolved.vibe?{name:t.resolved.vibe.name||''}:null});
  save();t.saved=true;$('#ql-try-save').textContent='已存到底片';st.textContent='已存到底片。';
 }catch(e){st.textContent='保存失败：'+(e?.message||e);}
};
document.addEventListener('click',e=>{const im=e.target?.closest?.('.ql-char-thumb-s,#ql-char-thumb');if(!im||!im.src)return;const ov=document.createElement('div');ov.className='ql-thumb-zoom';ov.innerHTML='<img alt="">';ov.firstChild.src=im.dataset.full||im.src;ov.onclick=ev=>{ev.stopPropagation();ov.remove();};const host=document.querySelector('#ql-overlay');(host&&!host.hidden?host:document.body).append(ov);});
$('#ql-char-thumb-upload').onclick=()=>$('#ql-char-thumb-file').click();
$('#ql-char-thumb-file').onchange=async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;try{await qlSetEditImage(await qlReadFileDataUrl(f));qlShowEditThumb();const done=qlApplyEditThumb();$('#ql-character-status').textContent=done?'词条头像已更新。':'头像已选好，点“保存角色词条”后生效。';}catch(err){$('#ql-character-status').textContent='读取图片失败：'+(err?.message||err);}};
$('#ql-char-thumb-clear').onclick=()=>{qlEditThumb='';qlEditFull='';qlShowEditThumb();const done=qlApplyEditThumb();$('#ql-character-status').textContent=done?'已移除词条头像。':'已移除（保存后生效）。';};
$('#ql-try-avatar').onclick=async()=>{
 const t=qlLastTry,st=$('#ql-try-status');if(!t)return;
 try{
  await qlSetEditImage(t.url);qlShowEditThumb();
  const done=qlApplyEditThumb();
  st.textContent=done?'已设为这个词条的头像，在词条列表里能看到。':'头像已选好，点上面的“保存角色词条”后生效。';
 }catch(e){st.textContent='设置失败：'+(e?.message||e);}
};
function qlFillTryConfig(){
 const c=cfg(),sel=$('#ql-try-config'),a=$('#ql-try-artist'),v=$('#ql-try-vibe');if(!sel)return;
 const old=[sel.value,a.value,v.value];
 sel.innerHTML='<option value="custom">自己搭配（画师串 + Vibe）</option><option value="">跟随取景区当前配置</option>'+(c.combinations||[]).map((x,i)=>'<option value="c:'+i+'">组合：'+esc(x.name||('组合 '+(i+1)))+'</option>').join('');
 const size=$('#ql-try-size'),oldSize=size?.value||'';
 if(size){const opts=c.provider==='openai'?[['','跟随当前尺寸'],['1024x1024','正方形 · 1024 × 1024'],['1024x1536','竖版 · 1024 × 1536'],['1536x1024','横版 · 1536 × 1024']]:[['','跟随当前尺寸'],['832x1216','竖版 · 832 × 1216'],['768x1344','长竖版 · 768 × 1344'],['1024x1024','正方形 · 1024 × 1024'],['1216x832','横版 · 1216 × 832'],['1344x768','宽横版 · 1344 × 768']];size.innerHTML=opts.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');if(opts.some(([value])=>value===oldSize))size.value=oldSize;}
 a.innerHTML='<option value="-1">不用画师串</option>'+(c.presets||[]).map((x,i)=>'<option value="'+i+'">'+esc(x.name||('画师串 '+(i+1)))+'</option>').join('');
 v.innerHTML='<option value="-1">不用 Vibe</option>'+(c.vibes||[]).map((x,i)=>'<option value="'+i+'">'+esc(x.name||('分组 '+(i+1)))+'</option>').join('');
 if([...sel.options].some(o=>o.value===old[0]))sel.value=old[0];if([...a.options].some(o=>o.value===old[1]))a.value=old[1];if([...v.options].some(o=>o.value===old[2]))v.value=old[2];
 $('#ql-try-custom').hidden=sel.value!=='custom';
}
try{qlFillTryConfig();}catch{}
{const sel=$('#ql-try-config');if(sel){sel.onchange=()=>{$('#ql-try-custom').hidden=sel.value!=='custom';};sel.onfocus=qlFillTryConfig;$('#ql-try-artist').onfocus=qlFillTryConfig;$('#ql-try-vibe').onfocus=qlFillTryConfig;}}
$('#ql-try-draw').onclick=async()=>{
 qlFillTryConfig();
 const btn=$('#ql-try-draw'),st=$('#ql-try-status'),img=$('#ql-try-img');
 const appearance=$('#ql-character-appearance').value.trim();
 if(!appearance){st.textContent='外貌词还是空的，先写点东西再试画。';return;}
 if(btn.dataset.busy==='1')return;
 btn.dataset.busy='1';btn.disabled=true;btn.textContent='生成中…';st.textContent='正在提交…';
 const c=cfg();const prevChars=c.characters;
 const draft={name:'试画角色',characterKey:null,characterName:'',characterAvatar:'',appearance,gender:$('#ql-character-gender')?.value||'',updatedAt:Date.now()};
 try{
  // 把正在编辑的草稿临时放进词库，走和正文一样的名字替换流程；用完立刻还原，不保存。
  c.characters=[draft,...(prevChars||[]).filter(x=>x&&String(x.name||'').split('|')[0]!=='试画角色')];
  const scene=String($('#ql-try-scene').value||'').trim();
  const choice=String($('#ql-try-config')?.value||'');
  let resolveFn=t=>resolveActiveGeneration(t);
  if(/^c:\d+$/.test(choice)){const idx=Number(choice.slice(2));resolveFn=t=>resolveCombinationGeneration(t,idx,c);}
  else if(choice==='custom'){const fake={...c,combinations:[{artistIndex:Number($('#ql-try-artist').value),vibeIndex:Number($('#ql-try-vibe').value)}]};resolveFn=t=>resolveCombinationGeneration(t,0,fake);}
  const resolved=qlResolveWithNames('(试画角色:1.2)'+(scene?', '+scene:''),getContext(),resolveFn);
  c.characters=prevChars;
  const sizeOv=String($('#ql-try-size')?.value||'');
  const url=await requestImage(resolved.prompt,resolved.negative,resolved.vibe,resolved.naiPromptData||null,null,sizeOv);
  img.src=url;img.hidden=false;qlLastTry={url,resolved,scene,name:$('#ql-character-name').value.trim(),size:sizeOv||(c.provider==='openai'?c.size:(c.naiWidth+'x'+c.naiHeight)),saved:false};$('#ql-try-actions').hidden=false;$('#ql-try-save').textContent='存到底片';
  st.textContent='试画完成（还没存）。满意的话可以存到底片，或设为这张角色卡的相册头像；不满意改外貌词再点一次。';
 }catch(e){st.textContent='试画失败：'+(e?.message||e);}
 finally{c.characters=prevChars;btn.dataset.busy='0';btn.disabled=false;btn.textContent='试画一张';}
};
$('#ql-character-save').onclick=()=>{const select=$('#ql-character-card'),characterKey=select?.value||'',name=$('#ql-character-name').value.trim(),appearance=$('#ql-character-appearance').value.trim(),isUserAppearance=characterKey==='__user__';if(!name){$('#ql-character-status').textContent='请填写条目名称。';return;}const card=!isUserAppearance&&characterKey!==''?(getContext()?.characters||[])[Number(characterKey)]:null;const outfits=qlEditOutfits.filter(o=>o&&String(o.text||'').trim()&&String(o.triggers||'').trim()).map(o=>({triggers:String(o.triggers).trim(),text:String(o.text).trim()}));const item={name,characterKey:isUserAppearance?'__user__':characterKey===''?null:String(characterKey),characterName:isUserAppearance?'用户外貌':card?.name||card?.avatar||'',characterAvatar:isUserAppearance?'':card?.avatar||'',appearance,outfits,gender:$('#ql-character-gender')?.value||'',thumb:qlEditThumb||'',thumbFull:qlEditFull||'',updatedAt:Date.now()};const edit=$('#ql-character-save').dataset.edit;const existing=edit!==undefined?cfg().characters[Number(edit)]:null;if(edit!==undefined&&existing)cfg().characters[Number(edit)]={...existing,...item};else if(isUserAppearance)cfg().characters.push(item);else cfg().characters.unshift(item);cfg().characters=isUserAppearance?cfg().characters.slice(-100):cfg().characters.slice(0,100);save();if(characterKey!=='')activeCharacterCardKey=String(characterKey);else activeCharacterCardKey='__unbound';delete $('#ql-character-save').dataset.edit;$('#ql-character-save').textContent='保存角色词条';$('#ql-character-name').readOnly=false;$('#ql-character-editor').hidden=true;renderLibrary();$('#ql-character-status').textContent=isUserAppearance?'已保存用户外貌条目：'+item.name:(characterKey!==''?'已保存，并绑定到角色卡：'+item.characterName:'已保存角色词条（尚未绑定角色卡）。');};$('#ql-outfit-add').onclick=()=>{qlEditOutfits.push({triggers:'',text:''});qlRenderOutfits();};
$('#ql-character-cancel').onclick=()=>{delete $('#ql-character-save').dataset.edit;$('#ql-character-save').textContent='保存角色词条';$('#ql-character-name').readOnly=false;$('#ql-character-name').value='';$('#ql-character-appearance').value='';$('#ql-character-card').value='';qlEditOutfits=[];qlRenderOutfits();$('#ql-character-editor').hidden=true;$('#ql-character-status').textContent='已切换到新建模式。';};$('#ql-character-card').onchange=()=>{activeCharacterCardKey=$('#ql-character-card').value||'';characterLibraryStarted=false;$('#ql-character-editor').hidden=true;renderLibrary();};
qlBindGenericWordsUi();
{const cb=$('#ql-vf-generic'),st=$('#ql-vf-generic-state');const paint=()=>{if(st){st.textContent=cb.checked?'　✓ 已开启':'　已关闭';st.classList.toggle('is-on',cb.checked);}};if(cb){cb.checked=cfg().viewfinderGeneric!==false;paint();cb.onchange=()=>{cfg().viewfinderGeneric=cb.checked;save();paint();qlUpdateFinalPreview();};}}
try{renderFloatBallSettings($('#ql-fb-settings'));}catch(err){console.warn('[拾帧] 悬浮球设置初始化失败',err);}
{const c0=qlJellyCfg(),on=$('#ql-jelly-on'),sc=$('#ql-jelly-scope'),tp=$('#ql-jelly-tap'),dr=$('#ql-jelly-drag'),sk=$('#ql-jelly-shake'),js=$('#ql-jelly-strength'),msg=$('#ql-jelly-shake-msg');
 if(on){on.value=c0.on?'on':'off';on.onchange=()=>{qlJellyCfg();cfg().jellyOn=on.value==='on';save();};}
 if(sc){sc.value=c0.scope;sc.onchange=()=>{qlJellyCfg();cfg().jellyScope=sc.value;save();};}
 if(tp){tp.checked=c0.tap;tp.onchange=()=>{qlJellyCfg();cfg().jellyTap=tp.checked;save();};}
 if(dr){dr.checked=c0.drag;dr.onchange=()=>{qlJellyCfg();cfg().jellyDrag=dr.checked;save();};}
 if(sk){sk.checked=c0.shake;sk.onchange=async()=>{qlJellyCfg();cfg().jellyShake=sk.checked;save();if(sk.checked){if(msg)msg.textContent='';await qlJellyEnableMotion(t=>{if(msg)msg.textContent=t;});}else if(msg)msg.textContent='';};}
 if(js){js.value=['soft','bouncy'].includes(cfg().jellyStrength)?cfg().jellyStrength:'mid';js.onchange=()=>{cfg().jellyStrength=js.value;save();};}}
{const q=id=>$(id),bx=q('#ql-jelly-burst'),box=q('#ql-burst-box'),mode=q('#ql-burst-mode'),n=q('#ql-burst-n'),pw=q('#ql-burst-power'),dc=q('#ql-burst-decay');
 if(bx&&mode&&n&&pw&&dc){const paint=()=>{const b=qlBurstCfg();bx.checked=cfg().jellyBurst===true;box.style.display=bx.checked?'':'none';mode.value=b.mode;n.value=b.n;pw.value=Math.round(b.power*100);dc.checked=b.decay;q('#ql-burst-n-v').textContent=b.n+' 次';q('#ql-burst-power-v').textContent=Math.round(b.power*100)+'%';};
  const set=()=>{qlJellyCfg();const c=cfg();c.jellyBurst=bx.checked;if(bx.checked)c.jellyOn=true;c.jellyBurstMode=mode.value;c.jellyBurstN=Number(n.value);c.jellyBurstPower=Number(pw.value)/100;c.jellyBurstDecay=dc.checked;save();paint();};
  [bx,mode,n,pw,dc].forEach(el=>el.addEventListener('input',set));paint();}}
{const b=$('#ql-diag-restore');if(b)b.onclick=()=>qlDialog({title:'图片恢复排查',message:qlDiagnoseRestore(),showCancel:false});}
{const ac=$('#ql-nai-auto-coords');if(ac){ac.checked=!!cfg().naiAutoCoords;ac.onchange=()=>{cfg().naiAutoCoords=ac.checked;save();};}}
{const sel=$('#ql-missing-name-action');if(sel){sel.value=qlMissingAction();sel.onchange=()=>{cfg().missingNameAction=sel.value;save();};}}
{const sel=$('#ql-appearance-mode');if(sel){sel.value=qlCharacterAppearanceMode();sel.onchange=()=>{cfg().characterAppearanceMode=sel.value;save();qlSyncCharacterAppearanceEntries();};}}
$('#ql-character-start').onclick=()=>{try{qlFillTryConfig();}catch{}qlEditThumb='';qlEditFull='';qlShowEditThumb();qlEditOutfits=[];qlRenderOutfits();const key=$('#ql-character-card').value||'';if(key===''){$('#ql-character-status').textContent='请先选择一张角色卡或「用户外貌」。';return;}characterLibraryViewAll=false;$('#ql-character-view-all').textContent='查看全部角色词条';activeCharacterCardKey=key;characterLibraryStarted=true;$('#ql-character-editor').hidden=true;renderLibrary();$('#ql-character-status').textContent=key==='__user__'?'已进入用户外貌分组。':'已进入所选角色卡的编辑界面。';};
$('#ql-character-view-all').onclick=()=>{
 characterLibraryViewAll=!characterLibraryViewAll;
 $('#ql-character-view-all').textContent=characterLibraryViewAll?'返回当前角色卡':'查看全部角色词条';
 if(characterLibraryViewAll){$('#ql-character-editor').hidden=true;$('#ql-character-status').textContent='正在显示全部角色卡的词条，按所属角色卡分组。';}
 else $('#ql-character-status').textContent='已返回当前角色卡视图。';
 renderLibrary();
};
$('#ql-preset-save').onclick=()=>{const name=$('#ql-preset-name').value.trim(),positive=$('#ql-preset-positive').value.trim();if(!name||!positive){status('预设名称和正向画风串不能为空。');return;}const item={name,positive,negative:$('#ql-preset-negative').value.trim(),updatedAt:Date.now()};const edit=$('#ql-preset-save').dataset.edit;if(edit!==undefined&&cfg().presets[Number(edit)]?.id)item.id=cfg().presets[Number(edit)].id;if(edit!==undefined){cfg().presets[Number(edit)]=item;delete $('#ql-preset-save').dataset.edit;}else cfg().presets.unshift(item);cfg().presets=cfg().presets.slice(0,100);$('#ql-preset-edit-select').value=String(cfg().presets.findIndex(x=>x.name===item.name&&x.positive===item.positive));const savedIndex=cfg().presets.findIndex(x=>x.name===item.name&&x.positive===item.positive);if(savedIndex>=0){$('#ql-preset-save').dataset.edit=String(savedIndex);$('#ql-preset-save').textContent='保存修改';}save();renderLibrary();status('画师串已保存，可通过上方下拉框切换编辑。');};

}
jQuery(()=>{
 // 入口注册必须独立于面板创建判断：酒馆重复注入时，#ql-overlay 可能已存在，但魔法棒菜单项仍可能缺失。
 const ensureLiteLauncher=()=>{
  const menu=document.querySelector('#extensionsMenu');
  if(!menu)return false;
  let launch=menu.querySelector('#ql-chat-launch');
  if(!launch){
   // 若旧入口被酒馆移到其他容器，先复用节点，再放回原生魔法棒菜单。
   launch=document.querySelector('#ql-chat-launch')||document.createElement('div');
   launch.id='ql-chat-launch';
   launch.className='list-group-item flex-container flexGap5';
   launch.setAttribute('role','button');
   launch.setAttribute('tabindex','0');
   launch.title='打开拾帧';
   launch.innerHTML='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5h3l1.5-2h7l1.5 2h3A1.5 1.5 0 0 1 21.5 9v9A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18V9A1.5 1.5 0 0 1 4 7.5Z"/><circle cx="12" cy="13" r="3.5"/></svg><span>拾帧</span>';
  }
  if(launch.parentElement!==menu)menu.append(launch);
  launch.onclick=()=>{
   const overlay=document.querySelector('#ql-overlay');
   if(!overlay)return;
   overlay.hidden=false;
   document.body.classList.add('ql-modal-open');
   try{renderWorkLibrary();}catch(error){console.warn('[拾帧] 作品库打开时刷新失败',error);}
  };
  launch.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();launch.click();}};
  return true;
 };
 ensureLiteLauncher();
 try{initFloatBall({cfg:()=>cfg(),save:()=>save(),amp:()=>qlJellyCfg().amp,onClick:()=>{const overlay=document.querySelector('#ql-overlay');if(!overlay)return;overlay.hidden=false;document.body.classList.add('ql-modal-open');try{renderWorkLibrary();}catch(error){console.warn('[拾帧] 作品库打开时刷新失败',error);}}});}catch(err){console.warn('[拾帧] 悬浮球启动失败',err);}
 // 紧急关闭兜底：热重载时若 #ql-overlay 已存在，初始化块会跳过，
 // 旧弹窗可能没有关闭监听。委托处理关闭按钮、遮罩点击和 Esc，确保随时能退出。
 if(!document.documentElement.dataset.qlEmergencyCloseWatch){
  document.documentElement.dataset.qlEmergencyCloseWatch='1';
  const emergencyClose=()=>{
   const overlay=document.querySelector('#ql-overlay');
   if(overlay)overlay.hidden=true;
   document.body.classList.remove('ql-modal-open');
  };
  document.addEventListener('click',event=>{
   const target=event.target instanceof Element?event.target:null;
   if(target?.closest('#ql-close')){emergencyClose();return;}
   const overlay=document.querySelector('#ql-overlay');
   if(overlay&&event.target===overlay)emergencyClose();
  },true);
  document.addEventListener('keydown',event=>{
   if(event.key==='Escape'){
    const overlay=document.querySelector('#ql-overlay');
    if(overlay&&!overlay.hidden)emergencyClose();
   }
  },true);
 }
 if(!document.documentElement.dataset.qlLiteMenuWatch){
  document.documentElement.dataset.qlLiteMenuWatch='1';
  new MutationObserver(()=>ensureLiteLauncher()).observe(document.documentElement,{childList:true,subtree:true});
 }
 if(!$('#ql-overlay')){
  document.documentElement.insertAdjacentHTML('beforeend',html());
  const overlay=$('#ql-overlay');
  const panel=$('#shizhen-panel');
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-modal','true');
  panel.setAttribute('aria-label','拾帧');
  const close=$('#ql-close',panel);
  const open=()=>{
   overlay.hidden=false;
   document.body.classList.add('ql-modal-open');
   // 每次打开插件都从持久化设置重绘作品筛选，避免更新/重载后下拉框仍是空白。
   try{renderWorkLibrary();}catch(error){console.warn('[拾帧] 作品库打开时刷新失败',error);}
   const first=panel.querySelector('textarea,input,select,button');
   first?.focus({preventScroll:true});
  };
  const shut=()=>{overlay.hidden=true;document.body.classList.remove('ql-modal-open');};
  close.addEventListener('click',shut);
  overlay.addEventListener('click',e=>{if(e.target===overlay)shut();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!overlay.hidden)shut();});
  const mountLauncher=()=>{
   const menu=$('#extensionsMenu');
   if(!menu)return false;
   let launch=$('#ql-chat-launch');
   if(!launch){
    // 将入口注册到酒馆原生魔法棒/扩展菜单，而不是创建发送区新按钮。
    launch=document.createElement('div');
    launch.id='ql-chat-launch';
    launch.className='list-group-item flex-container flexGap5';
    launch.setAttribute('role','button');
    launch.setAttribute('tabindex','0');
    launch.title='打开拾帧';
    launch.innerHTML='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5h3l1.5-2h7l1.5 2h3A1.5 1.5 0 0 1 21.5 9v9A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18V9A1.5 1.5 0 0 1 4 7.5Z"/><circle cx="12" cy="13" r="3.5"/></svg><span>拾帧</span>';
    launch.addEventListener('click',open);
    launch.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
   }
   if(launch.parentElement!==menu)menu.append(launch);
   return true;
  };
  // 恢复此前稳定版本：菜单已存在就立即挂载；未创建时只等待首次出现。
  if(!mountLauncher()){
   const observer=new MutationObserver(()=>{
    if(mountLauncher())observer.disconnect();
   });
   observer.observe(document.body,{childList:true,subtree:true});
  }
   // 统一用捕获阶段委托处理所有主导航与子导航，减少移动端点击被内部控件/重绘节点打断的情况。
   panel.addEventListener('click',event=>{
    const node=event.target instanceof Element?event.target:null;
    const tab=node?.closest('button.ql-tab,button.ql-subtab');
    if(!tab||!panel.contains(tab))return;
    event.preventDefault();
    if(tab.classList.contains('ql-tab')){
     const target=tab.dataset.page;
     if(!target)return;
     panel.querySelectorAll('button.ql-tab').forEach(item=>{const active=item===tab;item.classList.toggle('active',active);item.setAttribute('aria-selected',String(active));});
     panel.querySelectorAll('[data-page-panel]').forEach(page=>{const active=page.dataset.pagePanel===target;page.hidden=!active;page.classList.toggle('active',active);});
     const page=panel.querySelector('[data-page-panel="'+target+'"]');
     if(page)page.scrollTop=0;
      if(target==='albums')history();
      if(target==='theater')try{renderTheater();}catch(error){console.error('[拾帧] 小剧场刷新失败',error);}
     return;
    }
    const target=tab.dataset.subpage;
    if(!target)return;
    // 这两个页面要先刷新列表再切换显示；但刷新函数本身一旦抛错，这个点击处理函数就会在
    // 还没走到下面「隐藏/显示」那几行之前被中断——表现就是按钮有按压反馈但页面死活切不过去。
    // 包一层 try/catch：刷新失败也不耽误把 tab 切过去，顺便把真正的报错打到控制台方便排查。
    if(target==='character-library'){try{renderLibrary();}catch(error){console.error('[拾帧] 角色词库刷新失败',error);}}
    if(target==='work-library'){try{renderWorkLibrary();}catch(error){console.error('[拾帧] 作品库刷新失败',error);}}
    const scope=tab.closest('.ql-page')||panel;
    scope.querySelectorAll('button.ql-subtab').forEach(item=>{const active=item===tab;item.classList.toggle('active',active);item.setAttribute('aria-selected',String(active));});
    scope.querySelectorAll('[data-subpage-panel]').forEach(page=>{const active=page.dataset.subpagePanel===target;page.hidden=!active;page.classList.toggle('active',active);});
    const page=scope.querySelector('[data-subpage-panel="'+target+'"]');
    if(page)page.scrollTop=0;
   },true);
  init();
  migrateLegacyImageRecords().catch(error=>console.error('[拾帧] 旧图片缓存迁移失败',error));
  migrateLegacyPromptImages().catch(error=>console.error('[拾帧] 提示词预览图迁移失败',error));
  migrateLegacyVibeThumbs().catch(error=>console.error('[拾帧] Vibe 预览图迁移失败',error));
 }
 observeStatusbarFrames();
 // 扩展启用时先扫描现有聊天；再观察酒馆正文重绘，避免事件时序导致 marker 一直以原文显示。
 let inlineScanTimers=[];
 // 判断“最新一条消息”是不是还有标记原文原封不动地留在当前 DOM 里：有就说明还没渲染成功，兜底重扫
 // 应该继续等；message.mes 里压根没有任何标记，或者 DOM 里已经找不到标记原文，就说明没必要再扫了，
 // 用这个来让下面的滚动重试自己知道什么时候该停，而不是靠瞎猜一个固定时长。
 const qlLatestMessageStillPending=()=>{
  try{
   const context=getContext();const chat=context?.chat;
   if(!Array.isArray(chat)||!chat.length)return false;
   const messageIndex=chat.length-1;const message=chat[messageIndex];
   if(!message||message.is_user||message.is_system||typeof message.mes!=='string')return false;
   if(!/image###|title###|eggroom###/.test(message.mes))return false;
   const host=document.querySelector('.mes[mesid="'+messageIndex+'"] .mes_text');
   if(!host)return true;
   if(isHostBeingEdited(host))return true;
   return /image###|title###|eggroom###/.test(qlCollectLogicalText(host).text);
  }catch(error){return false;}
 };
 const scheduleInlineScan=()=>{
  if(qlGenerationActive)return;
  inlineScanTimers.forEach(timer=>clearTimeout(timer));
  // 刷新酒馆页面时，扩展脚本通常比聊天记录的 DOM 渲染更早就绪：原来只到 1200ms 的兜底窗口，
  // 在聊天较长、设备较慢时可能还没等到消息渲染完就已经用完，导致刷新后没有任何一次扫描真正生效，
  // 只能等到用户点一下编辑铅笔（强制触发 DOM 变动）才会被 MutationObserver 捕捉到。这里把兜底窗口拉长，
  // 并加一次较晚的扫描，减少对“手动点一次铅笔”的依赖。
  inlineScanTimers=[80,250,600,1200,2500,4500,7000,9000].map(delay=>setTimeout(()=>processLatestAssistantMessage().catch(e=>console.warn('[拾帧 Lite] 正文标记扫描失败',e)),delay));
  // 9 秒的固定兜底窗口对彩蛋聊天室这种“一长串 chat_msg + eggroom 整段”的超长消息可能还是不够：
  // 酒馆把这么长的正文重新格式化进 .mes_text 本身花的时间就可能超过 9 秒，9 秒内怎么扫都扫空，
  // 只有等用户之后随便点一下编辑铅笔（这时候早就过了不止 9 秒）才补扫到。9 秒后不直接放弃，
  // 改成每 3 秒检查一下“最新消息是不是还没渲染好”，还没好就继续扫，扫好了自己停，最长等到 60 秒。
  const rollOnce=()=>{
   if(qlGenerationActive)return;
   if(!qlLatestMessageStillPending())return;
   processLatestAssistantMessage().catch(e=>console.warn('[拾帧 Lite] 正文标记扫描失败',e));
   if(Date.now()<rollDeadline)inlineScanTimers.push(setTimeout(rollOnce,3000));
  };
  const rollDeadline=Date.now()+60000;
  inlineScanTimers.push(setTimeout(rollOnce,12000));
 };
 scheduleInlineScan();
 const chatObserver=new MutationObserver(records=>{
  // 酒馆点击“编辑消息”时可能只切换 .mes 的 class/编辑区状态，不一定增删 .mes_text；
  // 退出编辑、保存或取消后也必须重新扫描并补回“相册收录”按钮。
  const relevant=records.some(record=>{
   if(record.target?.closest?.('.mes'))return true;
   return [...(record.addedNodes||[])].some(node=>node.nodeType===1&&(node.matches?.('.mes, .mes_text')||node.querySelector?.('.mes_text')));
  });
  if(relevant){scheduleInlineScan();processPhonePhotos().catch(e=>console.warn('[拾帧 Lite] 小手机照片触发失败',e));}
 });
 chatObserver.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style']});
 try{qlInstallRoster();}catch(e){console.warn('[拾帧] 名单占位符安装失败',e);}
 try{qlSyncCharacterAppearanceEntries();}catch(e){console.warn('[拾帧] 角色外貌模式世界书同步失败',e);}
 if(!eventSource||!event_types)return;
 let scanTimer=null;
 const scheduleScan=()=>{if(cfg().enabled===false)return;if(scanTimer)clearTimeout(scanTimer);scanTimer=setTimeout(()=>{
  scanTimer=null;
  if(cfg().enabled===false)return;
  processLatestAssistantMessage().catch(e=>console.warn('[拾帧 Lite] 自动触发失败',e));
  processStatusbarFrames().catch(e=>console.warn('[拾帧 Lite] 状态栏触发失败',e));
  processPhonePhotos().catch(e=>console.warn('[拾帧 Lite] 小手机照片触发失败',e));
 },120);};
 // 生成结束与 swipe 是稳定兜底；如果当前酒馆版本提供流式事件，则在完整 marker 到达时提前触发。
 // CHAT_CHANGED / MESSAGE_EDITED（若该酒馆版本提供）是比 MutationObserver 更明确的信号：
 // 切换聊天、刷新页面后聊天记录加载完成、以及编辑消息保存/取消，都应该直接重新扫描一次正文，
 // 而不是只依赖 DOM 变动去“猜”是否相关，这样可以明显减少“必须先点一下编辑铅笔才会变得可点”的情况。
 // 流式输出期间不扫描正文；消息结束后单独等待 DOM 稳定再扫描。
 if(event_types.GENERATION_STARTED)eventSource.on(event_types.GENERATION_STARTED,()=>{
  qlSetGenerationActive(true);
  inlineScanTimers.forEach(timer=>clearTimeout(timer));inlineScanTimers=[];
 });
 if(event_types.GENERATION_ENDED)eventSource.on(event_types.GENERATION_ENDED,()=>{
  qlSetGenerationActive(false);
  setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
   processLatestAssistantMessage().catch(e=>console.warn('[拾帧 Lite] 生成结束后正文扫描失败',e));
   processStatusbarFrames().catch(e=>console.warn('[拾帧 Lite] 生成结束后状态栏扫描失败',e));
   processPhonePhotos().catch(e=>console.warn('[拾帧 Lite] 生成结束后小手机照片扫描失败',e));
   // 彩蛋聊天室那段 eggroom…eggend 文字一般是整条消息最后输出的，又经常带一长串 chat_msg，
   // 酒馆把这么长的尾巴渲染进 .mes_text 可能比这里的单次扫描慢——只扫一次很容易刚好扫空。
   // 补一轮 scheduleInlineScan() 的多次兜底重扫，不要只靠“恰好有别的 DOM 变动”去间接带一下，
   // 减少“必须手动点一下编辑铅笔才会出现”的情况。
   scheduleInlineScan();
  })),350);
 });
 for(const name of ['GENERATION_STOPPED','CHAT_CHANGED']){const en=event_types[name];if(en)eventSource.on(en,()=>qlSetGenerationActive(false));}
 for(const name of ['MESSAGE_SWIPED','CHAT_CHANGED']){
  const eventName=event_types[name];
  if(eventName)eventSource.on(eventName,scheduleScan);
 }
 // MESSAGE_EDITED 单独处理：手动把内容粘贴进消息编辑框再保存（比如 API 出问题时，先在别处把
 // image###/eggroom### 这段内容缓存好，再粘贴回这条消息里）也会触发这个事件，但酒馆把粘贴的长文本
 // 重新渲染进 .mes_text 可能比下面这个单次 120ms 扫描慢，容易扫空、之后就没有任何重试，只能手动再点一次
 // 编辑铅笔（强制触发一次新的 DOM 变动）才会被 MutationObserver 兜底捕捉到。改成和生成结束后一样走
 // scheduleInlineScan() 的多次重扫 + 最长 60 秒轮询，不再只扫一次就放弃。
 if(event_types.MESSAGE_EDITED)eventSource.on(event_types.MESSAGE_EDITED,()=>{scheduleScan();scheduleInlineScan();});
 if(event_types.CHAT_CHANGED)eventSource.on(event_types.CHAT_CHANGED,()=>{autoTasks.clear();renderBindings();renderLibrary();});
 // 取景框是独立生图区：切换角色卡/聊天时不清空它的提示词、角色外貌或当前配置。
 if(event_types.CHARACTER_SELECTED)eventSource.on(event_types.CHARACTER_SELECTED,()=>{renderBindings();renderLibrary();renderViewfinderRoles();syncViewfinderAlbumTargets();});
});



/* 拾帧 Lite 魔法棒入口兜底。
 * SillyTavern 会在打开/重建扩展菜单时替换菜单 DOM，因此始终按当前菜单节点幂等挂载。
 */
jQuery(() => {
 const mountShizhenMagicWand = () => {
  const menu = document.querySelector('#extensionsMenu');
  if (!menu) return false;
  let launch = menu.querySelector('#ql-chat-launch');
  if (!launch) {
   launch = document.createElement('div');
   launch.id = 'ql-chat-launch';
   launch.className = 'list-group-item flex-container flexGap5';
   launch.setAttribute('role', 'button');
   launch.setAttribute('tabindex', '0');
   launch.title = '打开拾帧';
   launch.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5h3l1.5-2h7l1.5 2h3A1.5 1.5 0 0 1 21.5 9v9A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18V9A1.5 1.5 0 0 1 4 7.5Z"/><circle cx="12" cy="13" r="3.5"/></svg><span>拾帧</span>';
   launch.addEventListener('click', () => {
    const overlay = document.querySelector('#ql-overlay');
    if (!overlay) {
     console.warn('[拾帧 Lite] 工作区尚未初始化，无法打开');
     return;
    }
    overlay.hidden = false;
    document.body.classList.add('ql-modal-open');
   });
   launch.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
     event.preventDefault();
     launch.click();
    }
   });
  }
  if (launch.parentElement !== menu) menu.append(launch);
  return true;
 };
 mountShizhenMagicWand();
 if (!document.documentElement.dataset.qlMagicWandObserver) {
  document.documentElement.dataset.qlMagicWandObserver = '1';
  const observer = new MutationObserver(() => mountShizhenMagicWand());
  observer.observe(document.documentElement, { childList: true, subtree: true });
 }
 document.addEventListener('click', () => mountShizhenMagicWand(), true);
});
setTimeout(()=>{try{if(qlTrimRecords())save();}catch{}},4000);
// 页面加载几秒后顺手静默查一次有没有拾帧更新；勾了「自动检测并拉取」才会真拉取到硬盘，
// 不会自己刷新页面（怕打断正聊着的天），只在状态栏提示一句，等她自己下次刷新酒馆时生效。
setTimeout(async()=>{
 try{
  if(cfg().autoUpdateCheck===false)return;
  const info=await qlCheckExtensionVersion();
  if(info?.isUpToDate)return;
  const pulled=await qlPullExtensionUpdate();
  status('拾帧已自动拉取新版本（'+String(pulled?.shortCommitHash||'')+'），下次刷新酒馆页面后生效。');
  const updateStatus=$('#ql-update-status');if(updateStatus)updateStatus.textContent='已自动拉取到 '+String(pulled?.shortCommitHash||'')+'，刷新酒馆页面后生效。';
  const updatePullBtn=$('#ql-update-pull');if(updatePullBtn)updatePullBtn.hidden=true;
 }catch(e){console.warn('[拾帧] 自动检查/拉取更新失败（不影响正常使用）',e);}
},6000);

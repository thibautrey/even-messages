import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createServer } from 'vite';
import { buildInboxPage, resolveAvatarInput } from '../src/glasses/inboxLayout.ts';

const server = await createServer({configFile:false, server:{middlewareMode:true, hmr:false}, optimizeDeps:{disabled:true}});
after(() => server.close());
const { PageSender } = await server.ssrLoadModule('/src/glasses/pageRenderer.ts');
const chats = ['one','two','three'].map(id => ({id,title:id,accountId:'signal',previewText:'',unreadCount:0}));
const page = highlightedIndex => buildInboxPage({chats,highlightedIndex,withAvatars:false,now:1}).page;

for (const rejected of [false,true]) test(`inbox move with bridge rejection=${rejected}`, async () => {
  const updates = [], rebuilds = [];
  const sender = new PageSender({bridge:{
    rebuildPageContainer: async p => { rebuilds.push(p); return true; },
    textContainerUpgrade: async p => { updates.push(p.containerID); return !rejected; },
  },loadImage:async () => null});
  const first = page(0), next = page(1);
  await sender.send(first);
  const result = await sender.send(next);
  if (rejected) {
    assert.equal(result,'rebuilt');
    assert.equal(rebuilds.at(-1).textObject.find(t => t.content.includes('▶')).content.includes('two'), true);
  } else {
    assert.equal(result,'upgraded');
    assert.deepEqual(updates,next.texts.filter((t,i) => t.content !== first.texts[i].content).map(t => t.id));
  }
  assert.equal(await sender.send(next),'unchanged');
});

test('compact inbox sends the marker, moving window and counter in one bridge write per step', async () => {
  const writes = [], builds = [];
  const sender = new PageSender({bridge:{
    rebuildPageContainer: async p => { builds.push(p); return true; },
    textContainerUpgrade: async p => { writes.push(p.content); return true; },
  },loadImage:async () => null});
  const rows = Array.from({length:9}, (_,i) => ({...chats[0],id:String(i),title:`Chat ${i}`}));
  for (const i of [0,1,2,3,4,3]) {
    writes.length = 0;
    await sender.send(buildInboxPage({chats:rows, highlightedIndex:i, compact:true, withAvatars:false, now:1}).page);
    if (i === 0) continue;
    assert.equal(writes.length,1);
    assert.ok(writes[0].includes(`▶ Chat ${i}`));
    assert.ok(writes[0].includes(`${i+1}/9`));
  }
  assert.equal(builds.length,1);
});

test('avatar cursor moves between rich cards with two bitmap writes and no page rebuild', async () => {
  const rows=chats.map((chat,i)=>({...chat,avatarUrl:'avatar'+i}));
  const builds=[],images=[];
  const sender=new PageSender({bridge:{rebuildPageContainer:async p=>{builds.push(p);return true},textContainerUpgrade:async()=>true,updateImageRawData:async image=>{images.push(image.containerID);return true}},loadImage:async()=>new Uint8Array([1])});
  const pageAt=i=>buildInboxPage({chats:rows,highlightedIndex:i,avatarCursor:true}).page;
  const first=pageAt(0), next=pageAt(1);
  assert.deepEqual(first.images.map(i=>i.imageKey),['focus:arrow','avatar1','avatar2','blank']);
  assert.deepEqual(next.images.map(i=>i.imageKey),['avatar0','focus:arrow','avatar2','blank']);
  assert.ok(next.texts.every(t=>!t.content.includes('▶') && !t.capture));
  await sender.send(first); images.length=0; await sender.send(next);
  assert.equal(builds.length,1); assert.equal(images.length,2);
});

test('card inbox captures gestures with one blank-line text container, not a list', () => {
  const {page}=buildInboxPage({chats,highlightedIndex:1,textCapture:true});
  const captures=page.texts.filter(t=>t.capture);
  assert.equal(captures.length,1,'exactly one capture container');
  assert.equal(captures[0].content,' ','nothing to scroll: no native scroll animation');
  assert.equal(captures[0].height,288);
  assert.equal(page.inboxList,undefined,'a list would swallow swipes without events');
  assert.ok(page.texts.some(t=>t.content.includes('▶')));
});

test('avatar cursor capture uses a stable invisible 18-row block', () => {
  const many=Array.from({length:30},(_,i)=>({...chats[0],id:`c${i}`,title:`C${i}`}));
  const {page}=buildInboxPage({chats:many,highlightedIndex:5,avatarCursor:true});
  assert.equal(page.inboxList.length,18);
  assert.deepEqual(page.inboxList.map(i=>i.chatId),many.slice(0,18).map(c=>c.id));
  assert.ok(page.inboxList.every(i=>i.label.replace(/\u200b/g,'')==='' && i.label.length>=1));
  assert.equal(new Set(page.inboxList.map(i=>i.label)).size,18);
  assert.equal(resolveAvatarInput(page.inboxList,{currentSelectItemIndex:2}),many[2].id);
});

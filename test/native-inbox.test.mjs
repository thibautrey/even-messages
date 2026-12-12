import test from 'node:test';
import assert from 'node:assert/strict';
import * as layout from '../src/glasses/inboxLayout.ts';
const chats = Array.from({length:42}, (_,i)=>({id:`id${i}`,title:`Chat ${i}`,accountId:'signal',unreadCount:0}));
test('real inbox is a locally scrollable list; all conversations accessible by id across pages',()=>{
  const ids=[];
  for(let page=0;page<3;page++){
    const result=layout.buildInboxPage({chats,highlightedIndex:0,nativePage:page});
    assert.ok(result.page.inboxList, 'must use a firmware list rather than scrollable text');
    assert.equal(result.page.texts.some(t=>t.capture),false);
    assert.ok(layout.auditPage(result.page).ok);
    const items=result.page.inboxList;
    ids.push(...items.filter(i=>i.chatId).map(i=>i.chatId));
    assert.equal(items.some(i=>i.page===page+1),page<2);
    assert.equal(items.some(i=>i.page===page-1),page>0);
  }
  assert.deepEqual(ids,chats.map(c=>c.id));
});

test('rich native inbox pages keep cards, per-chat images and selection IDs together',()=>{
  const rows=chats.slice(0,9).map((c,i)=>({...c,avatarUrl:'avatar'+i,previewText:'Preview '+i, unreadCount:i}));
  const result=layout.buildInboxPage({chats:rows,highlightedIndex:0,nativePage:1,richNative:true});
  const {page}=result;
  assert.deepEqual(page.images.map(i=>i.imageKey), ['avatar4','avatar5','avatar6','avatar7']);
  assert.deepEqual(page.inboxList.filter(i=>i.chatId).map(i=>i.chatId),rows.slice(4,8).map(c=>c.id));
  assert.ok(page.texts.every(t=>!t.capture));
  assert.ok(page.texts[0].content.includes('Preview 4') && page.texts[0].content.includes('4 new'));
  assert.ok(layout.auditPage(page).ok);
  assert.deepEqual(result.page,layout.buildInboxPage({chats:rows,highlightedIndex:5,nativePage:1,richNative:true}).page);
});

test('rich inbox has arrow shortcuts with distinct native tap labels and no numbered titles',()=>{
  const {page}=layout.buildInboxPage({chats,highlightedIndex:0,nativePage:0,richNative:true});
  const shortcuts=page.inboxList.filter(i=>i.chatId);
  assert.ok(shortcuts.every(i=>i.label.replace(/\u200b/g,'')==='▶'));
  assert.equal(new Set(shortcuts.map(i=>i.label)).size,shortcuts.length);
  assert.ok(page.texts[0].content.startsWith('Chat 0'));
});

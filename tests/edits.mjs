import assert from 'node:assert/strict'
import {coordinates,applyEdits,indexToByte,byteToIndex} from '../SDK/edits.mjs'
const text='中文e\u0301🌏!', c=coordinates(text)
for(const [u,b] of [[0,0],[1,3],[2,6],[3,7],[4,9],[6,13],[7,14]]){
 assert.equal(indexToByte(text,u),b)
 assert.equal(byteToIndex(text,b),u)
}
for(const b of [-1,1,2,8,10,12,15,0.5])assert.throws(()=>c.toUTF16(b))
assert.throws(()=>c.toUTF8(5));assert.throws(()=>coordinates('\ud800'))
const e={start:9,end:13,replacement:'🌐',confidence:1,reason:'test'}
const apply=(edits,revision='1')=>applyEdits(text,revision,{sourceRevision:'1',encoding:'utf-8',edits})
assert.equal(apply([e]),'中文e\u0301🌐!')
assert.throws(()=>apply([e,{...e,start:7}]),/重叠/)
assert.throws(()=>apply([e],'2'),/过期/)
assert.equal(apply([{...e,start:13,end:14,replacement:''},e]),'中文e\u0301🌐')
console.log('PASS coordinates, conflicts and revisions')

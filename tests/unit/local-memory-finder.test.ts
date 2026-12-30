import {describe,expect,it} from 'vitest';
import {findLocalMemoryNotes,MAX_MEMORY_FINDER_QUERY_UNITS,type LocalMemorySearch} from '../../src/lib/localMemoryNoteFinder';

const memory=(id:string,title:string,content:string,updatedAt=1)=>({id:'memory:'+id,source:'memory' as const,title,content,updatedAt});
const found=(documents:unknown,query:string):LocalMemorySearch=>{
  const outcome=findLocalMemoryNotes(documents,query);
  if(outcome.kind!=='ok')throw Error('Expected bounded local match');
  return outcome.receipt;
};

describe('local memory chooser literal search',()=>{
  it('finds exact phrases across only eligible manual title or body, not token OR or fuzzy matches',()=>{
    const first=memory('walk','River stone walk','Yellow garden flowers.');
    const second=memory('harbor','Harbor list','A river stone fits the garden.');
    const both=memory('sketch','River stone sketch','A RIVER STONE beside the path.');
    const separate=memory('separate','River path','Stone garden.');
    const near=memory('near','River rocks','A garden pebble.');
    const old=memory('old','River stone old','x'.repeat(4097));
    let unrelatedBodyReads=0;
    const file={id:'file:walk',source:'file',get content(){unrelatedBodyReads++;throw Error('Do not read file text');}};
    const session={id:'session:walk',source:'session',get content(){unrelatedBodyReads++;throw Error('Do not read session text');}};
    const documents=[first,second,both,separate,near,old,file,session];
    const result=found(documents,'  RIVER stone  ');
    expect(result.rows).toEqual([
      {title:first.title,match:'title'},{title:second.title,match:'text'},{title:both.title,match:'both'},
    ]);
    expect(result.eligibleCount).toBe(5);expect(result.excludedCount).toBe(1);
    expect(result.rows.every(row=>Object.keys(row).sort().join(',')==='match,title')).toBe(true);
    expect(JSON.stringify(result)).not.toContain(second.content);
    expect(result.review(1,documents)).toEqual({title:second.title,text:second.content});
    expect(result.review(-1,documents)).toBeUndefined();expect(result.review(3,documents)).toBeUndefined();
    expect(result.review(1.5,documents)).toBeUndefined();
    expect(unrelatedBodyReads).toBe(0);
    expect(found(documents,'mountain lake').rows).toEqual([]);
  });
  it('validates bounded literal Unicode queries and refuses controls, blank and oversized input',()=>{
    const notes=[memory('leaf','Garden 🌿','A leafy garden café.'),memory('unicode','Spring plan','A quiet باغ.')];
    expect(found(notes,'🌿').rows).toEqual([{title:notes[0].title,match:'title'}]);
    expect(found(notes,'CAFÉ').rows).toEqual([{title:notes[0].title,match:'text'}]);
    expect(found(notes,'باغ').rows).toEqual([{title:notes[1].title,match:'text'}]);
    for(const query of ['', '   ', 'river\nstone','river\u202estone','\ud800', 'a'.repeat(MAX_MEMORY_FINDER_QUERY_UNITS+1),'界'.repeat(86),false,null]){
      expect(findLocalMemoryNotes(notes,query).kind).toBe('invalid-query');
    }
  });
  it('refuses ambiguous IDs, malformed sources and collections beyond declared bounds, without a partial search',()=>{
    const note=memory('same','River stone','A garden list.');
    const other={...note,title:'A different list'};
    const file={id:note.id,source:'file',content:'Other indexed garden.'};
    for(const collection of [[note,other],[note,file],[note,null],[note,{id:'unrecognized',source:'unknown'}],
      Array.from({length:65},(_,i)=>memory('entry-'+i,'River stone','A garden note.')),
      Array.from({length:1001},(_,i)=>({id:'file:entry-'+i,source:'file'})),new Array(1065),null]){
      expect(findLocalMemoryNotes(collection,'river stone').kind).toBe('unavailable');
    }
  });
  it('keeps old ineligible records intact, refuses accessor-backed identity and does not read old giant content',()=>{
    const old=memory('large','Garden old','x'.repeat(4097));
    const malformed=memory('bidi','Garden format','A garden\u202e.');
    const invalidRevision={...memory('revision','Garden other','A garden note.'),updatedAt:NaN};
    const current=memory('young','Garden current','Garden green.');
    const documents=[old,malformed,invalidRevision,current];
    const result=found(documents,'garden');
    expect(result.rows).toEqual([{title:current.title,match:'both'}]);
    expect(result.excludedCount).toBe(3);expect(documents[0]).toBe(old);
    let reads=0;
    const accessor={source:'memory',get id(){reads++;return 'memory:accessor';}};
    expect(findLocalMemoryNotes([accessor],'garden').kind).toBe('unavailable');expect(reads).toBe(0);
    const slot:unknown[]=[];
    Object.defineProperty(slot,'0',{get(){reads++;return current;}});
    const custom=[current];
    Object.defineProperty(custom,Symbol.iterator,{value(){reads++;throw Error('Do not iterate custom array');}});
    const revoked=Proxy.revocable([current],{});revoked.revoke();
    for(const collection of [slot,custom,new Array(1),revoked.proxy])expect(findLocalMemoryNotes(collection,'garden').kind).toBe('unavailable');
    expect(reads).toBe(0);
  });
  it('binds review to the exact collection, note object, revision and visible text, including equal-ID replacement',()=>{
    const first=memory('one','Same title','River stone garden.');
    const second=memory('two','Same title','Yellow river stone.');
    const documents=[first,second];
    const result=found(documents,'river stone');
    expect(result.rows).toHaveLength(2);
    expect(result.review(1,documents)?.text).toBe(second.content);
    expect(result.current([...documents])).toBe(false);
    expect(result.review(0,[...documents])).toBeUndefined();
    documents[0]={...first}; // same primitives, different actual saved note
    expect(result.current(documents)).toBe(false);
    expect(result.review(0,documents)).toBeUndefined();
    const fresh=found(documents,'river stone');
    documents[0].updatedAt++;
    expect(fresh.review(0,documents)).toBeUndefined();
    const refreshed=found(documents,'river stone');
    documents[0].content='River stone new garden.';
    expect(refreshed.review(0,documents)).toBeUndefined();
    const current=found(documents,'river stone');
    documents.push({...documents[0]});
    expect(current.current(documents)).toBe(false);
  });
});

describe('reviewed Finder note selection identity',()=>{
  it('resolves only the exact most recent current preview, not a title, clone or another note',()=>{
    const one=memory('one','Garden one','River stone path.'),two=memory('two','Garden two','River stone field.');
    const docs=[one,two],receipt=found(docs,'river stone');
    const first=receipt.review(0,docs)!;
    expect(receipt.selection(first,docs)).toBe(one);
    expect(receipt.selection({...first},docs)).toBeUndefined();
    expect(receipt.selection(first,[...docs])).toBeUndefined();
    const second=receipt.review(1,docs)!;
    expect(receipt.selection(first,docs)).toBeUndefined();
    expect(receipt.selection(second,docs)).toBe(two);
    two.content='Another river stone field.';
    expect(receipt.selection(second,docs)).toBeUndefined();
    const next=found(docs,'river stone'),fresh=next.review(1,docs)!;
    docs[1]={...two};
    expect(next.selection(fresh,docs)).toBeUndefined();
  });
  it('allows the ordinary local preview but refuses ambiguous selectable titles',()=>{
    const one=memory('one','Same title','River stone path.'),two=memory('two','Same title','Another garden.');
    const docs=[one,two],receipt=found(docs,'river stone'),preview=receipt.review(0,docs)!;
    expect(preview).toEqual({title:one.title,text:one.content});
    expect(receipt.selection(preview,docs)).toBeUndefined();
  });
});

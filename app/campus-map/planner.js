// Generated from the reviewed campus planner. Rebuild via sync-campus.py.
/* Native indoor planner. No alternate geometry, snap between floors, or multi-entrance teleport.
   Coordinates use local planar feet and positive drawing Y down. Edge costs are metres. */
function createPlanner(db,entries=null,alternateNumbers=[]) {
  const P=db.places,V=db.v,E=db.e,T=db.t,cache=new Map(),S=db.staff;
  const ids=new Map();
  // Additional internal links belong only to journeys between two names
  // in a single controlled enclosure. Never send through traffic into it.
  const inside=new Set(E.map(e=>e.within).filter(Boolean));
  for(let i=0;i<P.length;i++){
    const n=P[i].n;
    if(!ids.has(n))ids.set(n,i);
  }
  // A combined door sign may identify several codes for a single stop.
  // An independently registered number always retains its own record.
  const aliases=new Map();
  for(const [i,p]of P.entries()){
    const m=/^(\d{2})-(\d+[A-Z]?(?:,\s*\d+[A-Z]?)+)$/i.exec(p.n);
    if(!m)continue;
    for(const piece of m[2].split(',')){
      const code=m[1]+'-'+piece.trim();
      if(!ids.has(code)){ids.set(code,i);aliases.set(code,i);}
    }
  }
  // Merged number from the reviewed Drive crosswalk. Keep the one live destination.
  if(ids.has('08-128')&&!ids.has('08-124')){
    ids.set('08-124',ids.get('08-128'));aliases.set('08-124',ids.get('08-128'));
  }
  // An additional spelling names one existing stop by its durable key.
  // Keep these lookups independent of physical selections and graph edges.
  if(alternateNumbers.length){
    const keys=new Map(P.map((p,i)=>[p.key,i]));
    const clean=v=>v.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
    const used=new Set([...ids.keys()].map(clean));
    const kinds=new Set(['Hallway alias','Open area','Shared footprint','Shared area label','Vestibule door']);
    for(const [code,key]of alternateNumbers){
      const i=keys.get(key);
      if(typeof code!=='string'||!/^\d{2}-[a-zA-Z0-9][a-zA-Z0-9._/-]{0,26}$/.test(code)||
          used.has(clean(code))||i==null||P[i].b!==code.slice(0,2)||!kinds.has(P[i].kind))throw new Error('Review alternate number '+code);
      used.add(clean(code));ids.set(code,i);aliases.set(code,i);
    }
  }
  const matches=(code,level)=>P.flatMap((p,i)=>((p.n===code||aliases.get(code)===i)&&(level==null||p.p===String(level)))?[i]:[]);
  // Each trial attaches a staff area to at most one door to the main network.
  // This makes it impossible to cross a restricted section to shorten a public trip.
  if(entries && entries.offset!==V.length)throw Error('Entry check is for another version');
  const entryPoints=new Map((entries?.stops||[]).map(z=>[z.index,z]));
  const extension=entries?{v:V.concat(entries.v),e:E.concat(entries.e)}:null;
  function permitEntry(o){return !!entries&&o.entry&&!o.staff&&(!o.mode||o.mode==='walk');}
  const closedDoor=(tag,o)=>tag!=null&&o.closed?.length&&
    (o.closed.includes(String(tag))||o.closed.includes(tag));
  function permitted(e,o){
    if(closedDoor(e.door,o)||closedDoor(e.gateEnd,o))return false;
    // A single alternate entry serves the theatre support room. Opening
    // both arms would falsely turn the rear platform into a through-route.
    if(e.requiresClosed!=null&&!closedDoor(e.requiresClosed,o))return false;
    if((o.avoidSills||o.mode==='strict')&&e.sillMm>0)return false;
    if(e.option!=null&&o.oneTrial!=null&&o.oneTrial!==''&&String(e.option)!==String(o.oneTrial))return false;
    if(e.entry){
      return !!permitEntry(o) && (e.office==null||!!o.office) &&
        (e.gate==null||e.gate===(o.gate||entries.gates[0]));
    }
    if(e.within && (!o.permission||o.within!==e.within))return false;
    if(e.need && e.need.length && !o.permission)return false;
    if(e.option!=null && (!o.trial||o.mode==='strict'||o.mode==='nosteps'))return false;
    if((o.mode==='nosteps'||o.mode==='strict') && (e.k==='local-steps'||e.k==='stairs'||e.k==='sill'))return false;
    if(e.flags){
      if(o.mode==='strict' && e.flags.some(f=>['low','shutter','03-1101'].includes(f)))return false;
      if(o.closed&&e.flags.some(f=>o.closed.includes(f)))return false;
    }
    if(e.change!=null){
      const h=T[e.change];
      if(o.closed&&(o.closed.includes(h.k)||o.closed.includes(h.id)))return false;
      if(o.skipUncertain&&h.uncertain)return false;
      if(o.mode==='strict'&&(h.uncertain||(h.k==='ramp'&&((h.maxGrade??100)>100/12||(h.gap||0)>2||(h.width||0)<.9))))return false;
    }
    return true;
  }
  const staff = S ? {v:S.coords.map(pt=>[...pt,S.level]),e:S.edges.map(([a,b,m,door,key])=>({a,b,m,k:door?'door':'walk',door,need:key==null?['Staff']:['Staff',P[key].n]}))}:null;
  function build(o){
    let key=JSON.stringify([!!o.avoidSills,!!o.staff,!!o.permission,!!o.trial,String(o.oneTrial??''),o.mode||'walk',o.closed||[],!!o.office,!!o.skipUncertain,!!permitEntry(o),o.gate||0,o.within||null]);
    if(cache.has(key))return cache.get(key);
    let v=o.staff?staff.v:permitEntry(o)?extension.v:V,es=o.staff?staff.e:permitEntry(o)?extension.e:E;
    let adj=v.map(()=>[]);
    es.forEach((e,i)=>{
      if(o.staff?(closedDoor(e.door,o)||(!o.office&&e.need.length>1)):!permitted(e,o))return;
      adj[e.a].push(i);adj[e.b].push(i);
    });
    const comp=new Int32Array(v.length).fill(-1);
    let counter=0;
    for(let a=0;a<adj.length;a++){
      if(comp[a]>=0||!adj[a].length)continue;
      counter++;const q=[a];comp[a]=counter;
      while(q.length){
        const u=q.pop();
        for(const j of adj[u]){
          const e=es[j],z=e.a+e.b-u;
          if(comp[z]<0){comp[z]=counter;q.push(z);}
        }
      }
    }
    const g={v,es,adj,comp,root:o.staff?-1:comp[P[db.reference].d[0]]};
    if(cache.size>20)cache.delete(cache.keys().next().value);
    cache.set(key,g);return g;
  }
  function stops(i,o={},stop){
    if(i==null||!P[i])return [];
    if(o.staff)return S.stops.filter(r=>r.index===i && (stop==null||r.vertex===stop) && !closedDoor(r.door,o)).map(r=>r.vertex);
    if(permitEntry(o)&&entryPoints.has(i)){
      const z=entryPoints.get(i);
      return (z.office&&!o.office)||closedDoor(z.approach,o)?[]:[z.vertex];
    }
    const p=P[i],ends=p[o.permission?'r':'d'];
    if(!o.closed?.length||!p.doors?.length)return ends;
    // A corridor-side stop can terminate before the door. Suppress that
    // arrival only. Other entrances and through traffic at the same vertex
    // survive. Null tags denote a separate opening with no physical door ID.
    return ends.filter(u=>!p.doors.some(([v,tag])=>u===v&&closedDoor(tag,o))||
      p.doors.some(([v,tag])=>u===v&&!closedDoor(tag,o)));
  }
  function solve(start,end,g){
    const {comp,v,adj,es}=g;
    const valid=new Set(end.map(u=>comp[u]).filter(c=>c>=0));
    const roots=[...new Set(start)].filter(u=>valid.has(comp[u]));
    if(!roots.length)return null;
    const target=new Set(end);
    const heap=[],seen=new Float64Array(v.length).fill(Infinity),prev=new Int32Array(v.length).fill(-1);
    function add(u,m){
      let i=heap.length;
      while(i){const p=(i-1)>>1;if(heap[p][1]<=m)break;heap[i]=heap[p];i=p;}
      heap[i]=[u,m];
    }
    function pop(){
      const ans=heap[0],last=heap.pop();
      if(heap.length){
        let i=0;
        while(i*2+1<heap.length){
          let n=2*i+1;
          if(n+1<heap.length&&heap[n+1][1]<heap[n][1])n++;
          if(last[1]<=heap[n][1])break;
          heap[i]=heap[n];i=n;
        }
        heap[i]=last;
      }
      return ans;
    }
    for(const u of roots){seen[u]=0;add(u,0);}
    while(heap.length){
      const [u,m]=pop();if(m!==seen[u])continue;
      if(target.has(u)){
        const vs=[u],js=[];let x=u;
        while(prev[x]>=0){const j=prev[x],e=es[j];x=e.a+e.b-x;vs.push(x);js.push(j);}
        return {vs:vs.reverse(),js:js.reverse(),m};
      }
      for(const j of adj[u]){
        const e=es[j],w=e.a+e.b-u,y=m+e.m;
        if(y+1e-10<seen[w]){seen[w]=y;prev[w]=j;add(w,y);}
      }
    }
    return null;
  }
  function describe(r,g,o){
    const {es,v}=g;
    // Equal-length permission alternatives can share the same small approach.
    // Resolve ties using only access already required elsewhere on this trip.
    // Keep the selected edge whenever the route supplies no evidence for a switch.
    if(o.permission&&!o.staff){
      const simple=e=>e.k==='walk'&&e.layer==='optional'&&e.need?.length&&
        Object.keys(e).every(k=>['a','b','k','m','need','layer'].includes(k));
      const fixed=new Set(),choices=[];
      for(const [at,j]of r.js.entries()){
        const e=es[j];
        if(!e.need?.length)continue;
        const options=simple(e)?g.adj[e.a].filter(k=>{
          const t=es[k];
          return k!==j&&t.a===e.a&&t.b===e.b&&t.m===e.m&&simple(t);
        }):[];
        if(options.length)choices.push([at,j,options]);
        else for(const key of e.need)fixed.add(key);
      }
      if(choices.length){
        const js=r.js.slice(),covered=k=>es[k].need.every(name=>fixed.has(name));
        for(const [at,j,candidates]of choices){
          if(!covered(j))js[at]=candidates.find(covered)??j;
        }
        r={...r,js};
      }
    }

    const make=u=>({p:v[u][2],m:0,points:[v[u].slice(0,2)],start:u,end:u,need:[],flags:[],trials:[]});
    let leg=make(r.vs[0]);
    let raised=new Map(),parts=[leg],tests=new Set(),flags=new Set(),need=new Set(),changes=[],doors=[];
    r.js.forEach((j,i)=>{
      const e=es[j],a=r.vs[i],b=r.vs[i+1],via=(e.via||[]).slice();
      if(e.a!==a)via.reverse();
      for(const k of e.need||[]){need.add(k);if(!leg.need.includes(k))leg.need.push(k);}
      if(e.sillMm>0){
        const door=e.door??e.gateEnd;
        if(door!=null)raised.set(door,e.sillMm);
      }
      for(const k of e.flags||[]){flags.add(k);if(!leg.flags.includes(k))leg.flags.push(k);}
      if(e.option!=null){tests.add(e.option);if(!leg.trials.includes(e.option))leg.trials.push(e.option);}
      // A threshold may be split at its centre. Keep one ordered reference
      // even if both halves carry gateEnd or another door precedes it.
      const linked=e.gateEnd==null?[e.door]:e.a===a?[e.door,e.gateEnd]:[e.gateEnd,e.door];
      for(const id of linked)if(id!=null&&doors.at(-1)!==id)doors.push(id);
      if(e.change!=null){
        const h=T[e.change],step={...h,change:e.change,from:v[a][2],to:v[b][2],up:e.a===a?h.up:-h.up,m:e.m,points:[v[a].slice(0,2),...via,v[b].slice(0,2)]};
        leg.change=step;changes.push(step);
        leg=make(b);parts.push(leg);
      } else {
        leg.m+=e.m;leg.end=b;leg.points.push(...via,v[b].slice(0,2));
      }
    });
    return {...r,legs:parts,changes,sills:[...raised],options:[...tests],flags:[...flags],access:[...need],doors,
      ...(r.js.some(j=>es[j].within)?{inside:o.within}:{}),staff:!!o.staff,local:o.staff||g.comp[r.vs[0]]!==g.root};
  }
  function journeyBase(i,k,o={}){
    if(i==null||k==null)return null;
    // Consent allows a restricted approach only if direct routing cannot serve this pair.
    for(const permission of (o.permission&&!o.staff?[false,true]:[!!o.permission])){
      for(const skipUncertain of (o.skipUncertain?[true]:o.staff||o.mode==='strict'?[false]:[true,false])){
      const face=P[i]?.face,within=permission&&!o.staff&&face===P[k]?.face&&inside.has(face)?face:null;
      const flag={...o,permission,skipUncertain,within};const g=build(flag);
      const r=solve(stops(i,flag,o.startStaff),stops(k,flag,o.endStaff),g);
      if(r)return describe(r,g,flag);
      }
    }
    return null;
  }
  function journey(i,k,o={}){
    if(!permitEntry(o)||!entryPoints.has(i)&&!entryPoints.has(k))return journeyBase(i,k,{...o,entry:false});
    let best=null;
    const gates=o.gate?[o.gate]:entries.gates;
    for(const gate of gates){
      const q=journeyBase(i,k,{...o,gate});
      if(!q)continue;
      q.entry=true;
      q.gate=q.js.map(j=>extension.e[j]?.gate).find(Boolean);
      q.checks=[...new Set(q.js.map(j=>extension.e[j]?.zone).filter(Boolean))];
      if(!best||q.m<best.m)best=q;
    }
    return best;
  }
  function reach(o={}){
    if(permitEntry(o)&&!o.gate)return [...new Set(entries.gates.flatMap(gate=>reach({...o,gate})))].sort((a,b)=>a-b);
    const g=build({...o,within:null}),list=[];
    P.forEach((p,i)=>{if(stops(i,o).some(a=>g.root>=0&&g.comp[a]===g.root))list.push(i);});
    return list;
  }
  return {journey,reach,build,permitted,stops,solve,entryPoints,id:n=>ids.get(n),indices:ids,aliases,matches};
}
export { createPlanner };

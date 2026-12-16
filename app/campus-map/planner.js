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
  // Only these five office doors have verified stops inside the staff hall.
  // Add the live extension offset. Never infer a new stop by nearby coordinates.
  const officeStops=new Map(),staffGates=new Map();
  if(entries){
    const checks=new Map([
      ['rm-311-675e1942480f',[41,886407]], ['rm-311-3e9cfbca1111',[9,750062]],
      ['rm-311-3e9fdbca1113',[12,748318]], ['rm-311-3ea3c3ca1117',[15,748378]],
      ['rm-311-3ea6abca1119',[18,748572]]
    ]);
    for(const [i,z] of entryPoints){
      const out=checks.get(P[i]?.key);
      if(!out||!z.office||out[1]!==z.approach)continue;
      const vertex=entries.offset+out[0];
      if(entries.e.some(e=>e.office===i&&e.door===z.approach&&e.a===vertex))
        officeStops.set(i,vertex);
    }
    entries.e.forEach((e,j)=>{if(e.gate!=null&&entries.gates.includes(e.gate))staffGates.set(e.gate,E.length+j)});
  }
  const conflict=o=>!!(o.office&&o.officeApproach);
  function permitEntry(o){return !!entries&&o.entry&&!o.staff&&!conflict(o)&&(!o.mode||o.mode==='walk');}
  function outside(i,o){return o.officeApproach===true&&o.entry===true&&!o.office&&permitEntry(o)&&officeStops.has(i);}
  function openToStaffGate(vertex,o){
    // Internal staff pairs need an available authorized entrance too, even
    // when their shortest path never needs to cross the campus boundary.
    return (o.gate?[o.gate]:entries.gates).some(gate=>{
      const j=staffGates.get(gate);
      if(j==null)return false;
      const g=build({...o,gate}),e=g.es[j];
      return g.adj[e.a].includes(j)&&g.comp[e.a]===g.comp[vertex];
    });
  }
  const closedDoor=(tag,o)=>tag!=null&&o.closed?.length&&
    o.closed.some(id=>id!=null&&String(id)===String(tag));
  // This option cannot grant access to an unmarked sibling flight. In the
  // visitor projection a measured link retains its checked flag, but there
  // is no general trial mode. Other links require explicit atlas review.
  const measuredWalk=o=>o.measured===true&&!o.trial&&!o.staff&&(!o.mode||o.mode==='walk');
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
    if(e.option!=null||e.checked===true){
      const isolated=e.option!=null&&o.trial===true&&(!o.mode||o.mode==='walk');
      if(!isolated && !(e.checked===true&&measuredWalk(o)))return false;
    }
    if((o.mode==='nosteps'||o.mode==='strict') && (e.k==='local-steps'||e.k==='stairs'||e.k==='sill'))return false;
    if(e.flags){
      if(o.mode==='strict' && e.flags.some(f=>['low','shutter','03-1101'].includes(f)))return false;
      if(o.closed&&e.flags.some(f=>closedDoor(f,o)))return false;
    }
    if(e.change!=null){
      const h=T[e.change];
      if(closedDoor(h.k,o)||closedDoor(h.id,o)||closedDoor(h.nativeId,o))return false;
      if(e.checked===true&&h.checked!==true)return false;
      if(o.skipUncertain&&h.uncertain)return false;
      if(o.mode==='strict'&&(h.uncertain||(h.k==='ramp'&&((h.maxGrade??100)>100/12||(h.gap||0)>2||(h.width||0)<.9))))return false;
    }
    return true;
  }
  const staff = S ? {v:S.coords.map(pt=>[...pt,S.level]),e:S.edges.map(([a,b,m,door,key])=>({a,b,m,k:door?'door':'walk',door,need:key==null?['Staff']:['Staff',P[key].n]}))}:null;
  function build(o){
    let key=JSON.stringify([!!o.avoidSills,!!o.staff,!!o.permission,!!o.trial,measuredWalk(o),String(o.oneTrial??''),o.mode||'walk',o.closed||[],!!o.office,!!o.skipUncertain,!!permitEntry(o),o.gate||0,o.within||null]);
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
    if(i==null||!P[i]||conflict(o))return [];
    if(o.staff)return S.stops.filter(r=>r.index===i && (stop==null||r.vertex===stop) && !closedDoor(r.door,o)).map(r=>r.vertex);
    if(permitEntry(o)&&entryPoints.has(i)){
      const z=entryPoints.get(i);
      if(closedDoor(z.approach,o))return [];
      if(z.office&&!o.office){
        const vertex=officeStops.get(i);
        return outside(i,o)&&openToStaffGate(vertex,o)?[vertex]:[];
      }
      return [z.vertex];
    }
    const p=P[i],ends=p[o.permission?'r':'d'];
    if(!o.closed?.length||!p.doors?.length)return ends;
    // A corridor-side stop can terminate before the door. Suppress that
    // arrival only. Other entrances and through traffic at the same vertex
    // survive. Null tags denote a separate opening with no physical door ID.
    return ends.filter(u=>!p.doors.some(([v,tag])=>u===v&&closedDoor(tag,o))||
      p.doors.some(([v,tag])=>u===v&&!closedDoor(tag,o)));
  }
  // Equal distances are common around an island of shelving or a stair core.
  // Pick the same orientation for either request and return the actual walking
  // order. No turn preference may add even a millimetre or open a closed edge.
  function solve(start,end,g){
    if(!start.length||!end.length)return null;
    const reverse=Math.min(...start)>Math.min(...end);
    const r=reverse?shortest(end,start,g):shortest(start,end,g);
    if(reverse&&r){
      r.vs.reverse();r.js.reverse();
      r.m=r.js.reduce((s,j)=>s+g.es[j].m,0);
    }
    return r;
  }

  function chooseWalk(goals,prev,ties,g){
    const {es,v}=g;
    // Fast path when no station in the shortest chain has a second parent.
    const vs=[goals[0]],js=[];
    let u=vs[0];
    while(prev[u]>=0&&!ties?.has(u)){
      const j=prev[u],e=es[j];
      u=e.a+e.b-u;js.push(j);vs.push(u);
    }
    if(goals.length===1&&prev[u]<0)return {vs:vs.reverse(),js:js.reverse()};

    // Work backwards over only equal-distance predecessors in the active
    // graph. An incoming path at the same vertex can give a different turn,
    // so memoise per outgoing edge. Height changes split the horizontal runs.
    const memo=new Map(),arms=new Map();
    function approach(j,at){
      if(j<0||es[j].change!=null)return null;
      const e=es[j],a=e.a===at;
      const points=e.via||[];
      for(let i=0;i<=points.length;i++){
        const xy=i===points.length?v[a?e.b:e.a]:points[a?i:points.length-1-i];
        if(Math.abs(xy[0]-v[at][0])+Math.abs(xy[1]-v[at][1])>1e-9)return xy;
      }
      return null;
    }
    function turn(count,a,b,c){
      if(!a||!b||!c)return;
      const ax=b[0]-a[0],ay=b[1]-a[1],cx=c[0]-b[0],cy=c[1]-b[1];
      const angle=Math.atan2(Math.abs(ax*cy-ay*cx),ax*cx+ay*cy)*180/Math.PI;
      if(angle>=12-1e-6)count[3]++;
      count[4]+=Math.round(angle*1000);
    }
    function cost(j){
      if(arms.has(j))return arms.get(j);
      const e=es[j];
      // The profile has already excluded every ineligible edge. At an exact
      // tie avoid extra controlled crossings, raised sills and transfers. Then
      // minimise turns and deflection. Only count the remaining restricted
      // links last to avoid penalising a straight hall for having more nodes.
      const restricted=e.need?.length?1:0;
      const gate=restricted&&(e.door!=null||e.gateEnd!=null||e.within!=null);
      const c=[gate?1:0,e.sillMm>0?1:0,e.change!=null?1:0,0,0,restricted];
      if(e.change==null&&e.via?.length){
        const p=[v[e.a],...e.via,v[e.b]];
        for(let i=1;i+1<p.length;i++)turn(c,p[i-1],p[i],p[i+1]);
      }
      arms.set(j,c);return c;
    }
    function prefer(a,b){
      if(!b)return true;
      for(let k=0;k<a.score.length;k++){
        if(a.score[k]!==b.score[k])return a.score[k]<b.score[k];
      }
      if(a.u!==b.u)return a.u<b.u;
      if(a.parent?.u!==b.parent?.u)return (a.parent?.u??-1)<(b.parent?.u??-1);
      return (es[a.j]?.sourceIndex??a.j)<(es[b.j]?.sourceIndex??b.j);
    }
    function best(u,out){
      const code=(out+1)*v.length+u;
      if(memo.has(code))return memo.get(code);
      if(prev[u]<0)return {u,j:-1,score:[0,0,0,0,0,0]};
      let chosen=null;
      for(const j of ties?.get(u)??[prev[u]]){
        const edge=es[j],before=edge.a+edge.b-u;
        const parent=best(before,j),c=cost(j);
        const score=parent.score.map((n,k)=>n+c[k]);
        turn(score,approach(j,u),v[u],approach(out,u));
        const item={u,j,parent,score};
        if(prefer(item,chosen))chosen=item;
      }
      memo.set(code,chosen);return chosen;
    }
    let path=null;
    for(const u of goals){
      const chain=best(u,-1);
      if(prefer(chain,path))path=chain;
    }
    vs.length=0;js.length=0;
    while(path){
      vs.push(path.u);
      if(path.j>=0)js.push(path.j);
      path=path.parent;
    }
    return {vs:vs.reverse(),js:js.reverse()};
  }

  function shortest(start,end,g){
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
    const goals=[];let limit=Infinity,ties;
    while(heap.length){
      const [u,m]=pop();if(m!==seen[u])continue;
      if(m>limit+1e-10)break;
      if(target.has(u)){
        goals.push(u);limit=Math.min(limit,m);
        if(target.size===1)break;
        continue;
      }
      for(const j of adj[u]){
        const e=es[j],w=e.a+e.b-u,y=m+e.m;
        if(y+1e-10<seen[w]){
          seen[w]=y;prev[w]=j;ties?.delete(w);add(w,y);
        }else if(m<seen[w]&&Math.abs(y-seen[w])<=1e-10&&prev[w]!==j){
          if(!ties)ties=new Map();
          if(!ties.has(w))ties.set(w,[prev[w]]);
          ties.get(w).push(j);
        }
      }
    }
    if(!goals.length)return null;
    const route=chooseWalk(goals,prev,ties,g);
    route.m=route.js.reduce((sum,j)=>sum+es[j].m,0);
    return route;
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
        const door=e.door??e.gateEnd??e.sillKey;
        if(door!=null)raised.set(door,e.sillMm);
      }
      for(const k of e.flags||[]){flags.add(k);if(!leg.flags.includes(k))leg.flags.push(k);}
      if(e.option!=null&&!(e.checked&&measuredWalk(o))){tests.add(e.option);if(!leg.trials.includes(e.option))leg.trials.push(e.option);}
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
    return {...r,legs:parts,changes,measured:measuredWalk(o)?changes.filter(c=>c.checked===true).map(c=>c.change):[],sills:[...raised],options:[...tests],flags:[...flags],access:[...need],doors,
      ...(r.js.some(j=>es[j].within)?{inside:o.within}:{}),staff:!!o.staff,local:!!o.staff||g.root<0||g.comp[r.vs[0]]!==g.root};
  }
  function journeyBase(i,k,o={}){
    if(i==null||k==null)return null;
    // Consent allows a restricted approach only if direct routing cannot serve this pair.
    for(const permission of (o.permission&&!o.staff?[false,true]:[!!o.permission])){
      for(const skipUncertain of (o.skipUncertain?[true]:o.staff||o.mode==='strict'?[false]:[true,false])){
      const face=P[i]?.face,within=permission&&!o.staff&&face===P[k]?.face&&inside.has(face)?face:null;
      const flag={...o,permission,skipUncertain,within};const g=build(flag);
      const r=solve(stops(i,flag,o.startStaff),stops(k,flag,o.endStaff),g);
      if(r){
        const trip=describe(r,g,flag);
        // Search first without restricted approaches or unconfirmed lifts.
        // Use the selected profile (including all of its real closures) to
        // decide whether the result is cut off from the campus. The short
        // internal walk must not add a lift ride or a door to its directions.
        if(trip.local&&!o.staff&&((skipUncertain&&!o.skipUncertain)||(o.permission&&!permission))){
          const chosen={...flag,permission:!!o.permission,skipUncertain:!!o.skipUncertain,within:null};
          const connects=graph=>graph.root>=0&&graph.comp[r.vs[0]]===graph.root;
          if(connects(build(chosen))){
            trip.local=false;
            if(!chosen.skipUncertain&&!connects(build({...chosen,skipUncertain:true})))
              trip.campusViaUncertainLift=true;
            if(chosen.permission&&!connects(build({...chosen,permission:false})))
              trip.campusViaPermission=true;
          }
        }
        return trip;
      }
      }
    }
    return null;
  }
  function journey(i,k,o={}){
    if(conflict(o))return null;
    if(!permitEntry(o)||!entryPoints.has(i)&&!entryPoints.has(k))return journeyBase(i,k,{...o,entry:false});
    let best=null;
    const gates=o.gate?[o.gate]:entries.gates;
    for(const gate of gates){
      const q=journeyBase(i,k,{...o,gate});
      if(!q)continue;
      q.entry=true;
      const outsideIDs=[...new Set([i,k].filter(n=>outside(n,o)))];
      if(outsideIDs.length){
        q.officeApproach=true;
        q.outsideOffices=outsideIDs;
        q.staffAuthorizationGate=gate;
      }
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
  return {journey,reach,build,permitted,stops,solve,entryPoints,officeStops,outside,id:n=>ids.get(n),indices:ids,aliases,matches};
}
export { createPlanner };

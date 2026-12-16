"""Rebuild the exact publication-independent campus option from the reviewed atlas.
No private project, authoring receipt, native route or approval is modified.
"""
from pathlib import Path
import argparse, hashlib, json, gzip, collections, sys, re
from build_campus_overlay import build, read_rows, MODEL, ROOMS

def sha(b):return hashlib.sha256(b).hexdigest()
def load(p):return json.loads(p.read_bytes())
def dump(p,v):
    p.write_text(json.dumps(v,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n')
def check(cond,why):
    if not cond:raise ValueError(why)
def select(q,fields):return {k:q[k] for k in fields.split() if k in q}
def build_option(graph,viewer,sourcefile,checks,project):
    facts=load(sourcefile)
    project=project/'app'
    output=project/'campus-map'
    indoor=project/'indoor-project'
    source=select(facts['source'],'modelSha256 roomsSha256')
    check(source==dict(modelSha256=MODEL,roomsSha256=ROOMS),'Source identity changed')
    src=(graph/'publish.json').read_bytes()
    planner=(graph/'router.js').read_text()
    html=viewer.read_bytes()
    check(html.count(b'/*CAMPUS_HANDOFF*/location.hash')==1 and planner.encode() in html,'Re-embed this planner in the viewer first')
    # Check the actual graph embedded in the atlas. Deriving both from a path name
    # would let an old prepared HTML silently disagree with the native app.
    from base64 import b64decode
    packed=re.findall(rb'"network":"([a-zA-Z0-9+/=]{5000,})"',html)
    graph_data=json.loads(src)
    check(len(packed)==1 and json.loads(gzip.decompress(b64decode(packed[0])))==graph_data,'Rebuild atlas from this graph')
    g=graph_data
    overlay=build(g,read_rows(checks/'links.csv'),read_rows(checks/'secondary.csv'),source)
    if isinstance(overlay,tuple):overlay=overlay[0]
    overlay['graphSha256']=sha(src)
    physical={q['name'][6:]:q for q in facts['nativeLevels'] if q['name'].startswith('Floor ')}
    levels={p:[physical[p]['id'],physical[p]['elevationFeet']] for p in sorted({v[2] for v in g['v']})}
    for p,(_,z) in levels.items():check(abs(z*.3048-g['levels'][p])<.0001,'Mismatched height '+p)
    ramps={str(x['nativeRampId']):x for x in facts['indoorRamps']['ramps']}
    clean=[]; shifts=[]; plane={}
    def allowed(e):
        return not any(e.get(k) for k in ['entry','within','need','staff','controlled','permission']) and e.get('option') is None and e.get('requiresClosed') is None
    for i,e in enumerate(g['e']):
        if not allowed(e):continue
        a,b=e['a'],e['b']
        row=select(e,'a b m k via door gateEnd flags change sillMm')
        row['sourceIndex']=i
        if 'change' in row:
            h=g['t'][row['change']]
            check(allowed(h) and h['service']=='Campus through' and h['edge']==i,'Unreviewed transfer')
            shifts.append(h)
            z0,z1=[levels[g['v'][u][2]][1] for u in [a,b]]
            pts=[g['v'][a][:2],*e.get('via',[]),g['v'][b][:2]]
            if h['k']=='ramp':
                z=[x[2] for x in ramps[h['id']]['pointsFeet']]
                if h['id']=='1622190':z.insert(0,z0)
                if h['id']=='1643796':z.append(z1)
            elif h['id']=='1696006':
                # Horizontal landing segments retain height. Repeated plan
                # positions are individual vertical rises, including the return.
                jumps=[j for j in range(1,len(pts)) if pts[j-1]==pts[j]]
                check(len(jumps)==h['steps'],'Stair progression has changed')
                z=[z0+(z1-z0)*sum(k<=j for k in jumps)/len(jumps) for j in range(len(pts))]
            else:
                if h['k']!='elevator':check(len(pts)==h['steps']+1,'Flight mismatch')
                z=[z0+(z1-z0)*j/(len(pts)-1) for j in range(len(pts))]
            check(len(pts)==len(z) and abs(z[0]-z0)<.001 and abs(z[-1]-z1)<.001,'Ramp or flight mismatch')
            row['z']=z
        else:
            check(g['v'][a][2]==g['v'][b][2],'Unclassified elevation change')
            plane[i]=e
        clean.append(row)
    # Share the worker's measured elevations for the physical guide layer.
    zpath={r['sourceIndex']:r['z'] for r in clean if 'z' in r}
    for slope in overlay['short']:
        slope['z']=zpath[slope['edgeId']]
        check(len(slope['path'])==len(slope['z']),'Guide and route elevations disagree')
    # An unmapped source label may use an existing unambiguous public
    # arrival, only on its own level. Never snap to a nearby stair or room.
    anchors=[]
    for p in g['places']:
        if p['status']!='Direct' or len(p['d'])!=1 or p['n']=='04-445':continue
        x,y,f=g['v'][p['d'][0]]
        if f!=p['textPlane'] or f not in levels:continue
        if p['key'].startswith('rm-') and not p['key'].startswith('rm-'+str(levels[f][0])+'-'):continue
        anchors.append(dict(key=p['key'],levelId=levels[f][0],point=[x,-y]))
    check(len({a['key'] for a in anchors})==len(anchors),'Duplicate landing key')
    overlay['anchors']=anchors
    # Export one camera choice for each public arrival. The three theatres
    # have reviewed upper thresholds. Other paired doors must match exact
    # outside portals from the native arrival audit or a checked setback.
    approvals={'04-112':(311,1487816,[1032294]), '04-S103':(311,1487816,[None]),
               '04-124':(311,1487816,[None]),
               '07-152':(311,311,[1028509,1026804]),
               '08-164':(1487816,1487816,[2064074,2064122]),
               '08-166':(1487816,1487816,[2064154,1514947])}
    # Consume native_arrivals.py's checked table, including deliberate
    # standoffs. Wall-defined openings without a native owner are reported
    # separately and need both reviewed wall faces. Never infer by distance.
    from math import dist
    checked=set()
    for file,allowedKinds in [
        ('arrival-bindings.csv',{'Exact portal','Portal setback','Normal setback'}),
        ('arrival-bindings-openings.csv',{'Wall opening'})]:
        for row in read_rows(checks/file):
            if row['Status']!='Direct' or row['Binding kind'] not in allowedKinds:continue
            u=int(row['Arrival vertex']);door=int(row['Door ID'])
            x,y,f=g['v'][u]
            check(row['Native floor']==f and 0<=float(row['Coordinate error mm'])<0.1
                  and dist((float(row['Arrival X ft']),float(row['Arrival Y ft'])),(x,-y))<=1e-7,
                  'Stale camera coordinate '+row['Number'])
            if row['Binding kind']=='Wall opening':
                check(row['Destination face'] and row['Outside face']
                      and row['Destination face']!=row['Outside face'],'Missing face evidence')
            else:
                check(row['Exact outside portal'].startswith(f"door:{levels[f][0]}:{door}:")
                      and row['Outside place key']!=row['Source key'],'Wrong native portal')
            checked.add((row['Source key'],u,door,f))
    anchored={a['key'] for a in anchors}
    direct={p['key'] for p in g['places'] if p['status']=='Direct' and p['n']!='04-445'}
    arrivals=[]
    reviewed=set()
    for p in g['places']:
        key=p['key']
        if key not in direct or key in anchored:continue
        name=p['n']
        check(p['d'] and p['d']==p['r'],'Check public arrival set '+name)
        doors=dict(p.get('doors',[]))
        if name in approvals:
            sourceId,levelId,wanted=approvals[name]
            check([doors.get(i) for i in p['d']]==wanted,'Arrival doors changed '+name)
            reviewed.add(name)
        else:
            # Retain the label's native level, including raised approaches
            # where the actual door belongs to the adjoining physical plane.
            sourceId=int(key.split('-')[1])
            levelId=levels[g['v'][p['d'][0]][2]][0]
            check(len(set(doors.values()))==len(p['d']) and set(doors)==set(p['d']),
                  'One distinct door required for each approach '+name)
            for i in p['d']:
                check((key,i,doors[i],g['v'][i][2]) in checked,'Unbound arrival '+name)
        check(key.startswith('rm-'+str(sourceId)+'-'),'Check arrival identity '+name)
        pts=[]
        for i in p['d']:
            x,y,f=g['v'][i]
            check(levels[f][0]==levelId,'Arrival height changed '+name)
            pts.append(dict(door=doors.get(i),point=[x,-y]))
        row=dict(key=key,sourceLevelId=sourceId,levelId=levelId,points=pts)
        if name=='04-124':
            check(key=='rm-311-2054e6ddb852' and p['kind']=='Hallway alias','Check rotunda sign')
            row['area']=p['t']
        arrivals.append(row)
    check(reviewed==set(approvals) and anchored|{a['key'] for a in arrivals}==direct,
          'Every Direct visitor stop must retain its camera targets')
    overlay['arrivals']=arrivals
    # The native project predates these separate hall positions. Publish only
    # independently approved public stops, never a point inside the related room.
    bykey={p['key']:p for p in g['places']}
    hall_specs={
        'landing:07-239:2375155:upper':('07-239 East landing','1','Upper hall only · stop before the slope'),
        'landing:07-239:2374473:upper':('07-239 West landing','1','Upper hall only · stop before the slope'),
        'approach:04-127:hall':('04-127 hall approach','1','04-126 by the lower ramp · no room entry'),
        'approach:04-420:hall':('04-420 hall approach','4','04-402 corridor only · no room entry'),
    }
    restricted={'approach:04-'+suffix+':hall' for suffix in ('109','118','121')}
    hall_keys={k for k in bykey if k.startswith(('approach:','landing:07-239:'))}
    interior='approach:04-443:inside'
    check(hall_keys==set(hall_specs)|restricted|{interior},'Review changed hall stops')
    inside=bykey[interior]
    check(inside['n']=='04-443 inside' and inside['kind']=='Interior stop'
          and inside['status']=='Local' and not inside['d'] and inside['r']==[3831]
          and inside['p']==inside['textPlane']=='4' and g['v'][3831][2]=='4'
          and interior not in anchored and interior not in direct,
          'The internal service side must be separate from the corridor reference')
    check(not any(e.get('door')==2131378 for e in clean),
          'The internal service door cannot be offered to visitors')
    for key in restricted:
        row=bykey[key]
        check(row['status']=='Permission' and not row['d'] and key not in anchored,
              'Controlled corridor must stay out of visitor stops')
    halls=[]
    for key,(number,f,label) in hall_specs.items():
        row=bykey[key]
        check(row['n']==number and row['b']==number[:2] and row['p']==row['textPlane']==f
              and row['status']=='Direct' and row['d']==row['r'] and len(row['d'])==1
              and g['v'][row['d'][0]][2]==f and row['supplement'] and not row['directory']
              and row['kind'] in ('Approach','Landing') and not row.get('doors') and key in anchored,
              'Review public hall stop '+key)
        halls.append(dict(key=key,number=number,name=label,building=row['b'],plane=f,
                         levelId=levels[f][0],elevationFeet=levels[f][1],upper=row['kind']=='Landing'))
    overlay['hallStops']=halls
    # Relationships describe nearby choices. Do not transfer endpoint lists,
    # merge duplicate numbers, or assign a route to a drawing reference.
    refs=[]
    for p in g['places']:
        if not p.get('relatedKey'):continue
        target=bykey[p['relatedKey']]
        check(p['status'] in ('Local','Hold') and target['key']!=p['key'],
              'Review changed related stop '+p['n'])
        if p.get('volumeOnly'):
            check(p['key']=='rm-1487353-3dc24c998731' and not p['d'] and not p['r']
                  and target['key']=='rm-694-2530f6583825' and target['p']=='2'
                  and target['status']=='Direct' and target['doors']==[[737,1352555]],
                  'Review lecture theatre entrance')
            reason='volume'
        elif target['key'] in restricted:reason='permission'
        elif target['key'] in hall_specs:reason='hall'
        elif target['status']!='Direct':reason='staff'
        else:reason='nearby'
        refs.append(dict(key=p['key'],relatedKey=target['key'],number=p['n'],label=target['n'],
                         reason=reason,levelId=levels[target['p']][0]))
    check(sum(item['reason']=='volume' for item in refs)==1,'Expected a single theatre volume')
    overlay['references']=refs
    dump(indoor/'campus-hallways.json',overlay)
    names={}
    # The campus plan uses nearest stops only as scope tags. Do not assign
    # rooms or create links by proximity. Also cover disconnected local groups.
    import heapq
    todo=[];adj=collections.defaultdict(list)
    for e in plane.values():
        a,b=e['a'],e['b']
        adj[a].append((b,e['m']));adj[b].append((a,e['m']))
    for p in g['places']:
        for v in p['d']:heapq.heappush(todo,(0,p['b'],v))
    from build_campus_overlay import OWNERS
    for h in shifts:
        own=OWNERS[h['id']].split('/')
        for v in [h['a'],h['b']]:heapq.heappush(todo,(0,own[0] if g['v'][v][2]=='1' else own[-1],v))
    while todo:
        dist,b,u=heapq.heappop(todo)
        if u in names:continue
        names[u]=b
        for v,l in adj[u]:
            if v not in names:heapq.heappush(todo,(dist+l,b,v))
    # Only ordinary walking and local stops are projected into native directions.
    # Keep stable graph indices. Permission, staff, trial and within-room edges
    # are absent even if an unrecognized host tries to enable such a flag.
    places=[select(p,'n key b d doors role status approachSills volumeOnly relatedKey') for p in g['places']]
    for row in places:
        if row['key'] in hall_specs and row['key'].startswith('approach:'):
            row['hallNotice']=bykey[row['key']]['note']
    transfers=[select(h,'k id name steps up uncertain width maxGrade gap') if allowed(h) and h.get('service')=='Campus through' else {} for h in g['t']]
    data=dict(source=source,graph=sha(src),v=g['v'],e=clean,t=transfers,reference=g['reference'],places=places,levels=levels,buildings=[names.get(i,'') for i in range(len(g['v']))])
    check(len(shifts)==52 and len(places)==1867 and len({p['key']for p in places})==len(places),'Review revised input')
    dump(output/'network.json',data)
    dump(output/'stops.json',[p['key'] for p in places if p['d'] and p['n']!='04-445'])
    # A bundled example is a pair of existing ordinary destinations.
    # Changing a sign never silently repoints the link to a different door.
    by_name={}
    for name in ('07-179','08-S101'):
        matches=[p['key']for p in places if p['n']==name and p['status']=='Direct' and p['d']]
        check(len(matches)==1,'West entry example needs two unambiguous public destinations')
        by_name[name]=matches[0]
    dump(output/'west-entrance.json',by_name)
    # Display the actual landing when a source sign belongs to another plane.
    # Do not edit the source, reinterpret the floor ID or create new endpoints.
    overrides={}
    for p in places:
        if not p['d'] or not p['key'].startswith('rm-'):continue
        ids={levels[g['v'][u][2]][0] for u in p['d']}
        check(len(ids)==1,'Multi-plane stop requires an explicit presentation rule')
        z=ids.pop()
        if not p['key'].startswith('rm-'+str(z)+'-'):overrides[p['key']]=z
    dump(output/'arrival-planes.json',overrides)
    content=planner.split("if(typeof module!==")[0].rstrip()
    (output/'planner.js').write_text('// Generated from the reviewed campus planner. Rebuild via sync-campus.py.\n'+content+'\nexport { createPlanner };\n')
    archive=gzip.compress(html,compresslevel=8,mtime=0)
    (output/'atlas.bin').write_bytes(archive)
    info=dict(source=source,graph=sha(src),planner=sha(planner.encode()),atlas=sha(html),asset=sha(archive),overlay=sha((indoor/'campus-hallways.json').read_bytes()),network=sha((output/'network.json').read_bytes()),vertices=len(g['v']),centralEdges=len(clean),transfers=len(shifts))
    dump(output/'manifest.json',info)
    print(json.dumps(info,indent=2))

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    for arg in ['graph','viewer','source','checks']:ap.add_argument('--'+arg,type=Path,required=True)
    ap.add_argument('--repo',type=Path,default=Path(__file__).resolve().parents[2])
    args=ap.parse_args()
    build_option(args.graph,args.viewer,args.source,args.checks,args.repo)

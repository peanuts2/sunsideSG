// SunSide SG v3: map and road geometry extension. Loaded after the v2 inline script.
'use strict';
(() => {
 const $ = id => document.getElementById(id);
 let map = null;
let layer = null;

function initializeMap() {
    if (map) {
        map.invalidateSize();
        return;
    }

    map = L.map('routeMap', {
        scrollWheelZoom: false
    }).setView([1.3521, 103.8198], 11);

    L.tileLayer(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors'
        }
    ).addTo(map);

    layer = L.layerGroup().addTo(map);
}
 const note=$('routeNote'), details=$('routeDetails');
 let activeToken=0;
 function point(s){const p=stops.get(String(s.BusStopCode));return p&&Number.isFinite(p.Latitude)&&Number.isFinite(p.Longitude)?[p.Latitude,p.Longitude]:null;}
 function km(a,b){const r=Math.PI/180,dLat=(b[0]-a[0])*r,dLon=(b[1]-a[1])*r;const x=Math.sin(dLat/2)**2+Math.cos(a[0]*r)*Math.cos(b[0]*r)*Math.sin(dLon/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(x)));}
 function angle(a,b){return bearing({Latitude:a[0],Longitude:a[1]},{Latitude:b[0],Longitude:b[1]});}
 function makeLeg(a,b,coords,source,warning=''){let length=0;for(let i=1;i<coords.length;i++)length+=km(coords[i-1],coords[i]);return {a,b,coords,source,warning,length};}
 function fallback(a,b,why){return makeLeg(a,b,[a,b],'straight',why);}
 // One OSRM request per journey, with stop coordinates as mandatory waypoints.
 // The public OSRM demo is a best-effort testing service, not production infrastructure.
 async function fetchRoad(points,signal){
   const coords=points.map(p=>`${p[1]},${p[0]}`).join(';');
   const url=`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`;
   const response=await fetch(url,{signal});
   if(!response.ok)throw new Error(`Routing service HTTP ${response.status}`);
   const json=await response.json();
   if(json.code!=='Ok'||!json.routes?.[0]||!json.waypoints)throw new Error('No drivable route found');
   const route=json.routes[0], legs=route.legs||[];
   if(legs.length!==points.length-1)throw new Error('Unexpected leg count');
   // Request legs separately only when needed for geometry: OSRM route geometry is continuous,
   // but leg boundaries are not exposed as indices. Instead split by waypoint proximity,
   // preserving ordering and flagging questionable matches.
   const poly=route.geometry.coordinates.map(c=>[c[1],c[0]]);
   const indexes=[0];let cursor=0;
   for(let k=1;k<points.length-1;k++){
     let best=Infinity,bestIdx=cursor;
     for(let t=cursor;t<poly.length;t++){
       const d=km(poly[t],points[k]);
       if(d<best){best=d;bestIdx=t;}
       if(t>cursor&&d<0.015)break;
     }
     indexes.push(bestIdx);cursor=bestIdx;
   }
   indexes.push(poly.length-1);
   return legs.map((leg,i)=>{
     const a=points[i],b=points[i+1];
     const slice=poly.slice(indexes[i],indexes[i+1]+1);
     const path=[a,...slice,b];
     const direct=km(a,b), road=leg.distance/1000;
     const ratio=road/Math.max(direct,0.08);
     const snapA=km(a,[json.waypoints[i].location[1],json.waypoints[i].location[0]]);
     const snapB=km(b,[json.waypoints[i+1].location[1],json.waypoints[i+1].location[0]]);
     const warning=ratio>3.5||snapA>0.12||snapB>0.12||road>12?'Possible incorrect road routing; inspect on map.':'';
     return {...makeLeg(a,b,path,'road',warning),length:road};
   });
 }
 function evaluate(legs,rows,start){
   let left=0,right=0,elapsed=0,valid=0,unverified=0;
   const features=[];
   legs.forEach((leg,i)=>{
     const minutes=segmentMinutes(rows[i],rows[i+1],leg.length);
     if(leg.warning||leg.source==='straight')unverified++;
     const sections=[];let totalLength=0;
     for(let j=1;j<leg.coords.length;j++){
       const a=leg.coords[j-1],b=leg.coords[j],d=km(a,b);
       if(d>0.003){sections.push({a,b,d});totalLength+=d;}
     }
     let used=0;
     sections.forEach(s=>{
       const fraction=s.d/totalLength;
       const mins=minutes*fraction;
       const when=new Date(start.getTime()+(elapsed+used+mins/2)*60000);
       const lat=(s.a[0]+s.b[0])/2,lon=(s.a[1]+s.b[1])/2;
       const sun=sunPosition(when,lat,lon);
       let exposed='none';
       if(sun.elevation>0){
         const rel=(sun.azimuth-angle(s.a,s.b))*Math.PI/180;
         const projection=Math.cos(sun.elevation*Math.PI/180)*Math.sin(rel);
         right+=mins*Math.max(0,projection);left+=mins*Math.max(0,-projection);
         if(projection>0.08)exposed='right';else if(projection< -0.08)exposed='left';
       }
       features.push({...s,exposed,warning:leg.warning||leg.source==='straight'});
       used+=mins;valid++;
     });
     elapsed+=minutes;
   });
   return {left,right,elapsed,valid,unverified,features};
 }
 
function draw(legs, calculation, rows) {
    initializeMap();
    layer.clearLayers();

    const color = {
        left: '#e98a28',
        right: '#387bd1',
        none: '#8494a3'
    };

    // Draw the calculated road segments
    calculation.features.forEach(s => {
        L.polyline([s.a, s.b], {
            color: color[s.exposed],
            weight: 5,
            opacity: s.warning ? 0.55 : 0.9,
            dashArray: s.warning ? '7 6' : undefined
        }).addTo(layer);
    });

    // Add boarding and alighting markers
    const a = point(rows[0]);
    const b = point(rows[rows.length - 1]);

    if (a) {
        L.circleMarker(a, {
            radius: 7,
            color: '#137c62',
            fillOpacity: 1
        }).bindPopup('Boarding stop').addTo(layer);
    }

    if (b) {
        L.circleMarker(b, {
            radius: 7,
            color: '#b73945',
            fillOpacity: 1
        }).bindPopup('Alighting stop').addTo(layer);
    }

    // Use actual route geometry to determine map boundaries
    const allCoordinates = legs.flatMap(leg => leg.coords);
    const bounds = L.latLngBounds(allCoordinates);

    // Wait until the browser has updated the layout
    requestAnimationFrame(() => {
        map.invalidateSize();

        if (bounds.isValid()) {
            map.fitBounds(bounds, {
                padding: [30, 30],
                maxZoom: 16,
                animate: false
            });
        }
    });
}

 const oldButton=$('calculate');
 oldButton.replaceWith(oldButton.cloneNode(true));
 const calculate=$('calculate');
 // Existing v2 selection handlers refer to the element by id, so cloning retains them.
 calculate.addEventListener('click',async()=>{
   const token=++activeToken;
   const i=Number(board.value),j=Number(alight.value),start=sgDate(departure.value);
   if(!start||!currentRoute.length||board.value===''||alight.value===''||j<=i){status('Choose a valid service, stops and departure time.',true);return;}
   const rows=currentRoute.slice(i,j+1),points=rows.map(point);
   if(points.some(p=>!p)){status('Missing coordinates for a selected stop.',true);return;}
   calculate.disabled=true;note.textContent='Calculating road route…';details.hidden=false;result.hidden=true;
   let legs,method='road';
   try{
     // Avoid giant demo-server requests; fallback explicitly instead of overloading it.
     if(points.length>35)throw new Error('More than 35 stops: demo routing limit');
     const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),12000);
     try{legs=await fetchRoad(points,controller.signal);}finally{clearTimeout(timeout);}
   }catch(err){method='fallback';note.textContent=`Road routing unavailable (${err.message}). Using straight lines; result is lower confidence.`;legs=points.slice(0,-1).map((p,k)=>fallback(p,points[k+1],err.message));}
   if(token!==activeToken)return;
   const calc=evaluate(legs,rows,start);draw(legs,calc,rows);
   const total=calc.left+calc.right,lp=total?Math.round(calc.left/total*100):0,rp=total?100-lp:0;
   const near=total<0.05||Math.abs(calc.left-calc.right)/total<0.12;
   const choice=near?'EITHER SIDE':calc.left<calc.right?'LEFT':'RIGHT';
   const confidence=method==='fallback'?'LOW — straight-line fallback':calc.unverified?'REVIEW NEEDED — suspicious road segments':'PROVISIONAL — unverified road routing';
   result.innerHTML=`<div class="small">RECOMMENDED SIDE</div><h2>${choice}</h2><p>${near?'Both sides have similar calculated exposure.':`Estimated lower side-window exposure: ${choice.toLowerCase()}.`}</p><div class="stats"><div class="stat">Left exposure share<strong>${lp}%</strong></div><div class="stat">Right exposure share<strong>${rp}%</strong></div></div><div class="bar"><div class="fill" style="width:${lp}%"></div></div><p class="small">Estimated duration: ${Math.round(calc.elapsed)} minutes · ${calc.valid} evaluated pieces · ${calc.unverified} questionable/fallback legs.</p><p class="small"><strong>Route confidence: ${escapeHTML(confidence)}</strong>. Routing is not verified against actual bus paths. No buildings, window geometry, traffic or cloud cover are modelled.</p>`;
   result.hidden=false;
   if(method==='road')note.textContent=calc.unverified?`${calc.unverified} leg(s) need review. Dashed map lines are questionable.`:'Road routing returned. Please inspect the path; ordinary car routes may differ from bus routes.';
   calculate.disabled=false;
 });
 // Hide stale map/results on any input changes.
[service,direction,board,alight,departure].forEach(el =>
    el.addEventListener('change', () => {
        activeToken++;

        if (layer) {
            layer.clearLayers();
        }

        details.hidden = true;
        result.hidden = true;
    })
);
})();

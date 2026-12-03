/* Continental Drift — worlds to start from.

   - Earth today: present-day continents, roughly today's plates, and their
     present motions (approximately the NNR-NUVEL-1A Euler poles).
   - History: Pangaea at 250 million years ago, driven forward to today and on
     another 250 million years. Each continent is a rigid block whose position
     through time is a handful of keyframed rotations. The simulation does the
     rest: the oceans that open, the trenches, the mountains where blocks meet.
   - Random worlds, made from a seed (the daily puzzle uses these).

   Every outline below was drawn by hand, simplified to a few dozen points per
   continent, from general knowledge of the map. Positions through time are
   approximate, after the broad picture in published reconstructions (fits of
   the Atlantic coasts, Gondwana, India's dash north, and one possible future
   supercontinent, "Pangaea Proxima"). No map data was copied. */
(function (root) {
'use strict';
const CD = root.CD || (typeof require !== 'undefined' ? require('./sim.js') : null);
const { W, H, N, DEG, VX, VY, VZ, LATC, LONC, RES } = CD;   // distances below are in degrees or ×RES cells

/* ---------------- Outlines: [lon, lat, lon, lat, ...] ---------------- */
const SHAPES = {
  northAmerica: [-166,68, -163,70, -156,71.3, -148,70.3, -141,69.7, -135,69, -129,70, -120,69, -115,67.8, -108,68, -102,67.8, -97,68.5, -94.5,70.5, -90,68.5, -86.2,66.5,
    -88,64, -91,63, -94,60, -93,58.6, -90,57, -85,55.2, -82.3,52.9, -79.5,51.5, -79,54.5, -77,57.5, -78,60.5, -77.5,62.5, -73,62.2, -70,61, -69,59, -65,60, -64,58, -61.5,56, -58,54, -56,52,
    -58,51.2, -60,50.2, -65,50, -66.5,49.2, -64.5,48.8, -65,47.5, -64,46.3, -61,46, -61,45.2, -66,43.8, -70,43.5, -70.5,41.8, -74,40.5, -75.5,38, -76,35, -77.5,34.5, -80.5,32, -81.2,30,
    -80,26.5, -80.5,25.2, -81.7,26, -82.7,28, -84,30, -86,30.4, -89,30.2, -90,29.1, -94,29.6, -97.2,27.7, -97.5,25, -97.7,22, -95.5,18.8, -94.5,18.2, -91,18.7, -90.5,21, -87,21.5,
    -87.5,18.5, -88.3,16, -84,15.8, -83.2,14, -83.6,11, -82,9, -79.5,9.5, -77.5,8.5, -77.9,7.2, -79.5,7.5, -80.5,8, -83,8.3, -85.7,10, -86.5,12, -88,13.3, -91.5,14, -94,16, -96.5,15.7,
    -100,17, -105.5,20, -105.5,22.5, -109,25.5, -112.5,29, -114.8,31.7, -114.5,30, -112,27, -110,24, -109.5,23, -112,24.5, -114,28, -115.5,29.5, -117,32.5, -118.5,34, -120.6,34.6,
    -122.5,37.5, -124.2,40.4, -124.5,43, -124,46.5, -124.7,48.4, -123,49, -125,50, -127.5,51, -130,54.5, -133,57, -136,58.5, -140,59.8, -146,60.8, -150,59.5, -152,58, -156,56.5,
    -160,55.5, -164,54.6, -162,56, -158,57.5, -157,58.7, -162,58.6, -164.5,60.5, -165,62.5, -164,63.5, -161,64.5, -166,65.3],
  baffin: [-62,67, -66,62, -72,62.8, -78,64.3, -74,67.5, -80,70, -88,70.5, -80,73.5, -72,72, -64,69],
  ellesmere: [-95,74, -80,74.5, -70,76.5, -65,80, -60,82, -75,83, -90,81.5, -95,79, -100,76],
  victoria: [-125,72, -118,74.5, -105,73.5, -101,70, -110,68.5, -117,69.5, -123,71],
  greenland: [-73,78, -66,80.5, -55,82, -40,83.5, -25,83, -18,81.5, -12,81, -20,77, -18,75, -22,72, -22,70, -26,68.5, -33,68, -38,65.5, -41,63, -43,60, -46,60.5, -49,62, -51,64,
    -53.5,66.5, -54,69, -52,70, -55,71.5, -56,74, -60,76, -67,76.5],
  cuba: [-85,21.8, -84,22.9, -80,23.2, -77,22, -74.2,20.2, -77.5,19.9, -78.5,21.5, -82,22.3],
  hispaniola: [-74.5,18.4, -72.7,19.9, -70,19.8, -68.4,18.6, -71,18.2],
  southAmerica: [-77,8.2, -75.5,10.5, -72,11.8, -71.5,10.5, -68,10.5, -64,10.5, -61.5,10.5, -60,8.3, -57,6, -54,5.5, -51.5,4, -50,1, -48,-1, -44.5,-2.5, -41,-3, -38,-4, -35.5,-5.5,
    -35,-9, -37,-12, -39,-16, -39.5,-19, -41,-22, -43,-23, -46,-24, -48.5,-26.5, -49,-28.5, -51,-31, -52.5,-33.5, -54,-34.8, -56,-34.8, -57.5,-35.5, -56.7,-36.5, -57.5,-38.2, -62,-39,
    -62.5,-41, -65,-41, -64,-42.5, -65.5,-45, -67.5,-46.5, -66,-48, -68.5,-50.5, -69,-52, -68.5,-54.5, -66.5,-55, -70,-55.2, -74,-53, -75.5,-50, -75.3,-46.5, -74,-43.5, -73.5,-40,
    -73.5,-37, -72,-33.5, -71.5,-30, -70.5,-25, -70.2,-20, -71.5,-17.5, -75,-15.5, -76.5,-13, -79,-8, -81,-6, -80.5,-3, -80.3,-0.5, -80,1, -78.8,1.5, -77.5,3.8, -77.3,6.5],
  africa: [-17,21, -16.5,24, -14.5,26.2, -13,27.7, -9.8,30, -9.5,32.5, -6.5,34, -5.9,35.8, -2,35.1, 1,36.5, 5,36.8, 10,37.2, 11,36.8, 10.3,34, 11.5,33.1, 15.2,32.3, 19,30.3, 20,32,
    23,32.6, 25,31.6, 29,30.9, 32.3,31.3, 32.5,30, 33.5,27, 35.5,24, 37.2,21, 38.5,18, 39.7,15.5, 41.7,13, 43.3,12.5, 44,10.5, 47,11.1, 51.2,11.8, 51,10.4, 49.5,6, 48,4.5, 46,2,
    43.5,-0.5, 41.5,-1.8, 40,-3.5, 39.2,-6, 39.5,-8, 40.5,-10.5, 40.6,-15, 37.5,-17.5, 35.5,-21, 35.5,-24, 33,-25.8, 32.8,-28.5, 30.8,-30.5, 28,-32.8, 25.5,-34, 22.5,-34, 20,-34.8,
    18.4,-34.2, 18,-32, 17,-29, 15.2,-27, 14.5,-23, 13.5,-21, 11.8,-17, 12,-13.5, 13.5,-11.5, 13.3,-9, 12,-6.1, 12.2,-5, 11,-3.5, 9.3,-1, 9.6,1, 9.5,3.5, 8.6,4.5, 6,4.3, 4.5,6.3,
    2,6.3, -1,5.1, -3,5, -5,5.1, -7.5,4.4, -9.5,5.5, -11.5,7, -13,8.4, -14.6,10.5, -15.3,11.8, -16.7,12.5, -17.2,14.7, -16.5,16.2, -16.2,19.5],
  madagascar: [49.3,-12, 50.5,-15.5, 49.5,-17.5, 48,-22, 47,-25, 45.2,-25.5, 43.7,-23.5, 43.3,-21.5, 44.3,-19.5, 44,-17, 46,-15.8, 47.5,-14.5],
  arabia: [32.5,30, 34.2,31.2, 35,33, 35.9,35.5, 36.2,36.8, 40,37, 44,37.2, 46,35, 47.5,31.5, 48,29.8, 48.5,28, 50,26.5, 51.5,25, 54,24.2, 56,26, 56.5,24.8, 58.5,23.5, 59.8,22.5,
    58.5,20.5, 57.5,18.9, 55,17, 52,15.8, 48,14, 45,12.8, 43.5,12.7, 42.8,15, 42.5,16.5, 40.8,19.5, 39,21.5, 38,24, 36.5,26, 35,28, 34.5,28.5, 33.5,28],
  india: [66.5,25.3, 67.5,26, 69.5,29, 70,32, 71,34, 73.5,34.5, 75,33, 78,30.5, 81,29, 85,27.5, 89,26.8, 92,27, 95,27.5, 93.5,24, 92.3,20.7, 91.8,22.5, 90.5,22, 88.5,21.6, 87,21.5,
    86.5,20, 84.5,18.5, 82.3,16.6, 80.3,15.5, 80.2,13, 79.8,10.3, 78.5,8.8, 77.5,8, 76.5,8.8, 75.5,11.5, 74.5,14.5, 73.4,16.5, 72.8,19, 72.7,21, 72.5,22.3, 70.5,20.8, 69,22.3,
    68.5,23.5, 67.3,24],
  sriLanka: [79.8,9.8, 81,8.5, 81.8,7.3, 81.3,6.2, 80,6, 79.8,7.5],
  // "Greater India": continental crust that ran north of today's India and is now pushed under Tibet.
  greaterIndia: [70,32, 71,34, 73.5,34.5, 75,33, 78,30.5, 81,29, 85,27.5, 89,26.8, 92,27, 95,27.5, 96,31, 92,34.5, 86,36, 80,37, 74,37.5, 70,35.5],
  eurasia: [-9,43, -8,43.7, -2,43.4, -1.5,46, -4.5,48, -1.5,48.7, 1.5,50, 4,51.5, 5,53.3, 8.5,53.7, 8.6,55.5, 8.2,57, 10.5,57.7, 10.5,56, 12.5,54.5, 14,54, 18.5,54.8, 21,55.5,
    21,57, 24,57.5, 24,59.4, 29.5,60, 23.5,60.2, 21.5,61, 21.5,63, 25.5,65, 22,65.8, 21,64.5, 17.5,62.5, 17,61, 18.5,59.5, 16.5,57, 14,55.5, 12.5,56, 11,58.5, 8,58, 5.5,58.5,
    5,61, 5.5,62.5, 10,64, 14,67, 16,69, 20,70, 26,71, 31,70.3, 33,69.3, 36,69, 41,67.5, 39,66, 35,64.4, 37,63.8, 41,66.3, 44,66.5, 44,68.5, 50,68, 54,68.5, 60,69, 66,69.5, 68,71,
    70,73, 73,72.5, 72,70, 74,68, 78,72.5, 80,73.5, 87,74, 90,75.5, 100,77, 105,77.7, 113,73.5, 120,73, 128,72.5, 131,71, 140,72.5, 150,71.5, 160,69.5, 170,70, 178,69.5, 180,68.5,
    186,67.5, 190,66, 186,64.5, 183,65, 178,64.5, 179,62.5, 174,61.5, 170,60, 164,59.8, 163,57.5, 162,56, 160,54, 158,51, 156.5,51, 156,57, 158,58, 161,60.3, 160,61.5, 156,61.5,
    152,59.2, 147,59.3, 143,59.3, 140,57.5, 137,54, 141,53.3, 140.5,50, 138,46.5, 135,43.5, 132,43, 129.5,41, 129.3,38, 129.5,36, 128.8,35, 126.5,34.5, 126.3,37, 125,38, 124.5,40,
    121.5,40.8, 118,39.2, 117.5,38.3, 119,37, 121.5,37.4, 122.5,37, 120.5,36, 119.5,35, 121,32.5, 122,30.5, 121.5,28.5, 119.5,25.5, 116.5,23, 113.5,22.2, 110.5,21, 109.5,21.5,
    108,21.5, 106.5,20.5, 105.7,18.8, 107,16.5, 109,13.5, 109.2,11.5, 107,10.5, 105,8.7, 104.8,10.5, 103,10.5, 101,12.5, 100,13.5, 99.2,10.5, 100.2,8, 101.5,6.8, 103.3,5, 104.2,1.5,
    103.5,1.3, 101.3,2.8, 100.3,5, 98.3,8, 98.5,10.5, 98.5,13, 97.6,16.5, 95.5,15.8, 94.2,16, 94.5,19, 92.3,20.7, 93.5,24, 95,27.5, 92,27, 89,26.8, 85,27.5, 81,29, 78,30.5, 75,33,
    73.5,34.5, 71,34, 70,32, 69.5,29, 67.5,26, 66.5,25.3, 61.5,25.2, 57.5,25.7, 56.5,27, 54,26.7, 51.5,27.8, 50.3,29.7, 48.5,30, 47.5,31.5, 46,35, 44,37.2, 40,37, 36.2,36.8,
    35,36.5, 32,36.1, 30,36.2, 28,36.7, 27,37.8, 26.5,39.5, 26.2,40.5, 24,40.5, 22.6,40.5, 23.3,39.2, 23,38, 22.8,36.5, 21.7,36.8, 21.2,38.3, 20.2,39.6, 19.4,41, 19.4,42, 18,42.7,
    16,43.5, 14,45, 13.5,45.7, 12.3,45.3, 12.4,44.2, 13.6,43.5, 14.5,42.2, 16,41.4, 18.5,40.2, 17,39.3, 16.6,38, 15.7,38, 16.1,39.5, 15.6,40, 14.5,40.6, 12.5,41.5, 11,42.5,
    10.2,43.9, 8.8,44.4, 7.5,43.8, 5,43.3, 3.2,43, 3.2,42, 0.8,41, -0.3,39.5, 0,38.7, -0.7,37.6, -2,36.7, -4.5,36.7, -5.6,36, -6.3,36.8, -7.5,37.2, -8.9,37, -8.8,38.7, -9.5,38.8,
    -8.8,40.5, -8.8,42],
  britain: [-5.5,50, -3.5,50.3, 1.3,51.2, 1.7,52.7, 0,53.5, -1.5,55, -2,56, -1.8,57.6, -3,58.6, -5,58.6, -6,57.5, -5.6,56, -4.8,54.8, -3,54.5, -3,53.3, -4.5,53, -4.2,51.6],
  ireland: [-6,52, -6,54, -7.3,55.3, -8.5,54.5, -10,53.5, -10,51.6, -8,51.5],
  iceland: [-24,65.5, -22,66.4, -18,66.2, -14.5,66.3, -13.5,65.2, -15,64.3, -18,63.4, -21,63.8],
  novayaZemlya: [52,71, 56,73.5, 61,76, 68,76.8, 64,75.3, 57,72, 55,70.5],
  sicily: [12.4,38.1, 15.6,38.3, 15.1,36.7],
  sumatra: [95.3,5.6, 98,4, 100.5,1, 103.8,-1, 106,-3, 105.8,-5.8, 104.5,-5.9, 102,-4, 100.5,-2, 98.5,1, 97,2.5],
  java: [105.2,-6.8, 106,-6, 108.3,-6.3, 111,-6.5, 112.7,-6.9, 114.5,-7.8, 112,-8.3, 108,-7.8],
  borneo: [109,1.5, 109.6,2, 111,2.5, 113,3.2, 115.5,5, 117,7, 119,5.2, 118.3,4.3, 117.7,1, 118.8,1, 116.5,-1.5, 116,-3.8, 114.5,-3.5, 111.5,-3, 110,-1.8, 109,0],
  sulawesi: [119.5,-5.5, 120.5,-2.5, 120.5,0.8, 124.8,1.5, 121.5,-1, 123,-4.5, 121.5,-5],
  luzon: [120,18.5, 122.3,18.5, 122,16, 124,13, 121,13.5, 120,15],
  mindanao: [122,7, 125.5,9.5, 126.5,7, 125.3,5.7],
  honshu: [130.9,34, 132.5,35.5, 135.5,35.7, 137,37, 139,38.2, 140,40, 140,41.4, 141.5,41.4, 142,39.5, 141,38, 140.8,36, 140.3,35, 139,34.8, 137,34.6, 135.2,33.8, 133.5,33.5, 131.5,33.8],
  kyushu: [129.7,33.5, 131.5,34, 131.8,32, 130.5,31],
  hokkaido: [140,41.5, 140.5,43.2, 141.8,45.5, 145.5,43.3, 143.5,42, 141,41.8],
  sakhalin: [142,46, 142.7,49, 142.2,54, 143.5,53, 143.5,49],
  taiwan: [120.1,23, 121,25.2, 121.9,24.5, 120.8,22],
  hainan: [108.6,19, 110,20.1, 111,19.5, 109.6,18.2],
  australia: [113.5,-22, 114.2,-26, 115,-30, 115.5,-33.5, 117.5,-35, 120,-34, 123.5,-33.8, 126,-32.3, 131,-31.5, 134,-32.8, 135.6,-34.8, 137.5,-35.5, 138.5,-34.2, 140,-37.5,
    143.5,-38.8, 146.5,-39, 150,-37.5, 151.3,-33.8, 153.5,-29, 153.2,-25.5, 150.5,-22.5, 149,-20.4, 146,-18.5, 145.3,-15, 143.5,-14, 142.5,-10.7, 141.5,-13, 141.6,-16.5, 140.5,-17.6,
    139,-17, 135.8,-15, 136.8,-12.2, 132.6,-11.5, 130.2,-12.5, 129.4,-15, 126.5,-14, 124.5,-16.4, 122.2,-17.5, 121,-19.5, 118,-20.4, 114.5,-21.8],
  newGuinea: [131,-1, 134,-0.8, 135.5,-3.2, 138,-1.7, 141,-2.6, 145,-4, 146,-5.5, 147.5,-6.5, 148,-8.5, 150.5,-10.5, 147,-10.2, 145,-8, 143.5,-8.5, 142.5,-9.3, 141,-9.1, 139,-8.1,
    138,-8.4, 137.6,-6, 135,-4.3, 132.5,-4, 132,-2.8],
  tasmania: [144.6,-40.7, 148.3,-40.9, 148,-43.2, 146,-43.6],
  nzNorth: [172.7,-34.4, 174.5,-35.8, 176,-37.5, 178.5,-37.7, 177,-39.5, 176,-41.5, 174.8,-41.3, 175,-39.5, 173.8,-39.2, 174.5,-37.5, 173,-35.5],
  nzSouth: [172.7,-40.5, 174.3,-41.7, 173,-43.5, 171.2,-44.5, 170.6,-46, 169,-46.6, 166.5,-46, 166.5,-45, 168.3,-44, 170.5,-43, 172,-41.5],
};
// Inland seas cut out of Eurasia.
const LAKES = {
  blackSea: [28,41.3, 27.8,42.8, 28.5,44, 29.7,45.3, 30.8,46.5, 33.5,46, 33,45.3, 32.5,45.4, 33.5,44.5, 35.5,45.1, 36.5,45.3, 38,47, 39,47.2, 38,46, 37.5,44.7, 39.5,43.5, 41.5,41.7,
    40,41, 37,41.2, 34,42, 32,41.8, 29,41.2],
  caspian: [47,44.5, 47.5,45.8, 49,46.5, 51,47, 53,46.8, 53,45.3, 51.2,44.5, 51,43, 52.7,42.5, 53,41, 53.9,40.5, 53.5,39, 53.9,37.3, 51,36.7, 49,38, 49.5,40.5, 48,42, 47,43.5],
};
// Antarctica as its coast latitude at each longitude.
const ANTARCTICA = [[-180,-78],[-160,-77],[-150,-76],[-140,-75],[-120,-74],[-100,-73],[-90,-72.5],[-75,-70],[-68,-68],[-64,-65],[-60,-63.5],[-57,-63.3],[-56,-73],[-45,-78],[-30,-76],
  [-20,-73],[-10,-71],[0,-70],[20,-70],[40,-69],[60,-67],[70,-69],[80,-67],[90,-66.5],[110,-66],[130,-66.5],[150,-68],[160,-70],[170,-72],[180,-78]];

/* Point in polygon on lon/lat, allowing outlines that run past 180°. */
function pip(poly, lon, lat) {
  let inside = false;
  for (const L of [lon, lon + 360, lon - 360]) {
    let c = false;
    for (let a = 0, b = poly.length - 2; a < poly.length; b = a, a += 2) {
      const xa = poly[a], ya = poly[a + 1], xb = poly[b], yb = poly[b + 1];
      if ((ya > lat) !== (yb > lat) && L < (xb - xa) * (lat - ya) / (yb - ya) + xa) c = !c;
    }
    if (c) { inside = true; break; }
  }
  return inside;
}
function bbox(poly) { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let k = 0; k < poly.length; k += 2) { x0 = Math.min(x0, poly[k]); x1 = Math.max(x1, poly[k]); y0 = Math.min(y0, poly[k + 1]); y1 = Math.max(y1, poly[k + 1]); } return [x0, x1, y0, y1]; }
/** Rasterise outlines into a mask on the grid (present-day frame). */
function rasterize(names, into, val) {
  const out = into || new Uint8Array(N);
  for (const nm of names) {
    if (nm === 'antarctica') {
      for (let c = 0; c < N; c++) {
        const lon = LONC[c], lat = LATC[c];
        let k = 0; while (k < ANTARCTICA.length - 2 && ANTARCTICA[k + 1][0] < lon) k++;
        const [x0, y0] = ANTARCTICA[k], [x1, y1] = ANTARCTICA[k + 1];
        const coast = y0 + (y1 - y0) * (lon - x0) / (x1 - x0);
        if (lat < coast) out[c] = val || 1;
      }
      continue;
    }
    const poly = SHAPES[nm], [x0, x1, y0, y1] = bbox(poly);
    for (let c = 0; c < N; c++) {
      const lat = LATC[c]; if (lat < y0 - 1 || lat > y1 + 1) continue;
      let lon = LONC[c];
      if (!((lon >= x0 - 1 && lon <= x1 + 1) || (lon + 360 >= x0 - 1 && lon + 360 <= x1 + 1))) continue;
      if (pip(poly, lon, lat)) out[c] = val || 1;
    }
  }
  return out;
}
function cutLakes(mask) {
  for (const nm in LAKES) {
    const poly = LAKES[nm], [x0, x1, y0, y1] = bbox(poly);
    for (let c = 0; c < N; c++) {
      if (!mask[c]) continue;
      const lat = LATC[c], lon = LONC[c];
      if (lat < y0 || lat > y1 || lon < x0 || lon > x1) continue;
      if (pip(poly, lon, lat)) mask[c] = 0;
    }
  }
}

/* ---------------- Blocks: which outlines make each plate ---------------- */
const BLOCKS = {
  northAmerica: { name: 'North American', hue: 28, shapes: ['northAmerica', 'baffin', 'ellesmere', 'victoria', 'greenland', 'cuba', 'hispaniola'] },
  southAmerica: { name: 'South American', hue: 95, shapes: ['southAmerica'] },
  africa: { name: 'African', hue: 45, shapes: ['africa'] },
  madagascar: { name: 'Madagascar', hue: 60, shapes: ['madagascar'] },
  arabia: { name: 'Arabian', hue: 10, shapes: ['arabia'] },
  india: { name: 'Indian', hue: 330, shapes: ['india', 'sriLanka'] },
  eurasia: { name: 'Eurasian', hue: 200, shapes: ['eurasia', 'britain', 'ireland', 'novayaZemlya', 'sicily', 'sumatra', 'java', 'borneo', 'sulawesi', 'luzon', 'mindanao', 'honshu', 'kyushu', 'hokkaido', 'sakhalin', 'taiwan', 'hainan'] },
  australia: { name: 'Australian', hue: 160, shapes: ['australia', 'newGuinea', 'tasmania', 'nzNorth', 'nzSouth'] },
  antarctica: { name: 'Antarctic', hue: 250, shapes: ['antarctica'] },
};

/* Mountain belts for "Earth today": [boost km of crust, half-width cells, lon,lat,...]. */
const RANGES = [
  [42, 1.2, 73,35.5, 77,33, 80,30.6, 84,28.9, 88,28.2, 92,28.4, 95,29],      // Himalaya
  [26, 4.5, 78,34.5, 84,33.5, 90,33, 96,32.5],                                  // Tibet
  [18, 1.5, 69,38, 74,39.5, 79,41.5, 86,43, 94,43.5],                            // Pamir, Tian Shan
  [8, 3.5, 90,47, 100,47, 110,45],                                              // Mongolia
  [24, 1.6, -77,8, -74,4, -78,-2, -76,-10, -70,-16, -68,-22, -69,-30, -70,-36, -71.5,-42, -73,-50],   // Andes
  [10, 3, -68,-17, -67,-22],                                                    // Altiplano
  [15, 2.6, -150,62, -136,60, -125,55, -118,50, -112,45, -108,40, -106,35, -108,31, -104,24, -100,19],   // Cordillera
  [18, 1, 6,44.2, 7.5,46, 10,46.6, 14,47, 16,47.5],                              // Alps
  [11, 0.8, -1.5,42.8, 2.5,42.5],                                               // Pyrenees
  [14, 0.8, 39.5,43.5, 44,42.6, 48,41.2],                                       // Caucasus
  [14, 1.8, 44,37, 47,34, 51,30, 56,28.3],                                      // Zagros
  [8, 3, 30,39, 38,39, 45,38, 52,34, 58,32, 64,33, 69,35],                      // Anatolia, Iran
  [10, 2, 36,7, 38,10, 39,13],                                                  // Ethiopian highlands
  [7, 2, 30,-9, 34,-2, 36.5,3],                                                 // East African rift shoulders
  [5, 4, 20,-28, 27,-26, 30,-21],                                               // Southern African plateau
  [6, 0.8, 59,50, 59,58, 60,65],                                                // Urals
  [6, 1, -85,34, -80,37, -77,40, -72,43.5, -68,46.5],                           // Appalachians
  [8, 1, 7,59, 12,62, 15,66, 19,69],                                            // Scandinavia
  [5, 1, 146,-37, 150,-32, 152,-27, 145,-17],                                   // Great Dividing Range
  [12, 1.5, 165,-72, 170,-80, -150,-86, -60,-82],                               // Transantarctic
  [9, 6, 40,-82, 80,-78, 120,-75, 140,-80],                                     // East Antarctic ice (stands in for the ice sheet's height)
  [9, 3, -42,64, -40,70, -38,76, -40,80],                                        // Greenland ice
  [8, 0.7, 131,33, 135,35, 138,36.5, 140,39, 141,42.5, 143,43.5],               // Japan arc
  [6, 0.7, 96,4, 101,-1, 105,-5, 110,-7.5, 114,-8],                             // Sunda arc
];

/* Present-day plate motions (Euler poles, °/Myr), approximately NNR-NUVEL-1A. */
const MOTIONS = {
  northAmerica: [-2.4, -84.0, 0.207], southAmerica: [-25.4, -124.6, 0.116], africa: [50.6, -74.0, 0.291],
  madagascar: [50.6, -74.0, 0.291], arabia: [45.2, -4.5, 0.546], india: [45.5, 0.3, 0.545],
  eurasia: [50.6, -112.4, 0.234], australia: [33.8, 33.2, 0.646], antarctica: [63.0, -115.9, 0.238],
  pacific: [-63.0, 107.3, 0.641], nazca: [47.8, -100.2, 0.743], cocos: [24.5, -115.8, 1.51],
};
const OCEAN_PLATES = {
  pacific: { name: 'Pacific', hue: 215, poly: [-114,30, -118,34, -122.5,37.5, -125,40.5, -130,48, -137,57, -145,59.5, -155,57, -165,53, -175,51, -180,51, -190,51, -197,53, -200,55,
    -206,51, -213,46, -217,42, -218,36, -220,33, -218,28, -217,22, -215,15, -215,11, -213,6, -207,-1, -203,-5, -195,-11, -188,-15, -184,-18, -180,-21, -177,-25, -178,-32,
    -181,-37, -184,-44, -187,-48, -194,-52, -200,-58, -192,-63, -170,-65, -150,-63, -130,-57, -118,-50, -112,-40, -110,-30, -112,-20, -105,-10, -103,0, -104,8, -105,15, -108,20,
    -110,23] },
  nazca: { name: 'Nazca', hue: 120, poly: [-103,0, -105,-10, -112,-20, -110,-30, -112,-40, -95,-44, -76,-46, -75,-40, -74,-33, -72.5,-25, -72,-20, -76.5,-16, -80.5,-8, -82,-3, -81.5,1,
    -80,4, -83,5, -90,2, -96,2] },
  cocos: { name: 'Cocos', hue: 300, poly: [-104,8, -105,15, -101,17.3, -95,15.3, -91,13.3, -87,11.5, -85,9, -83,5, -90,2, -96,2, -103,1] },
};
const HOTSPOTS = [
  ['Hawaii', 19.4, -155.3], ['Iceland', 64.4, -17.3], ['Yellowstone', 44.4, -110.7], ['Galápagos', -0.4, -91.5], ['Réunion', -21.2, 55.7],
  ['Kerguelen', -49.3, 69.5], ['Tristan da Cunha', -37.1, -12.3], ['Louisville', -51, -138], ['Afar', 11.5, 41], ['Samoa', -14.5, -170],
];

/* ---------------- Helpers to lay down crust ---------------- */
const NB4 = (c) => { const i = c % W, j = (c - i) / W; return [j > 0 ? c - W : -1, j < H - 1 ? c + W : -1, j * W + (i + 1) % W, j * W + (i + W - 1) % W]; };
/** Distance (in cells) from each cell to the nearest cell where src is set, through cells where pass is set. */
function bfsDist(src, pass, maxD) {
  const d = new Float32Array(N).fill(1e9), q = new Int32Array(N);
  let h = 0, t = 0;
  for (let c = 0; c < N; c++) if (src[c]) { d[c] = 0; q[t++] = c; }
  while (h < t) {
    const c = q[h++]; if (d[c] >= maxD) continue;
    for (const k of NB4(c)) if (k >= 0 && d[k] > d[c] + 1 && (!pass || pass[k])) { d[k] = d[c] + 1; q[t++] = k; }
  }
  return d;
}
/** Continental crust profile in a mask: thin at the coast, ~36-40 km inside, a little lumpy. */
function layContinent(p, mask, noise, t, rng) {
  const coast = new Uint8Array(N);
  for (let c = 0; c < N; c++) if (mask[c]) for (const k of NB4(c)) if (k >= 0 && !mask[k]) { coast[c] = 1; break; }
  const d = bfsDist(coast, mask, 8 * RES);
  for (let c = 0; c < N; c++) {
    if (!mask[c]) continue;
    const n = CD.fbm(noise, VX[c], VY[c], VZ[c], 4, 3);
    p.mask[c] = 1; p.cont[c] = 1; p.born[c] = t - 1000; p.vh[c] = 0; p.vt[c] = t;
    p.thick[c] = 33.3 + Math.min(d[c] / RES, 4) * 0.45 + Math.max(-1.2, n * 5);
  }
  // a fringe of continental shelf just offshore
  const dOut = bfsDist(mask, null, 1);
  return dOut;
}
function addRange(p, spec) {
  const [boost, w, ...pts] = spec;
  const segs = [];
  for (let k = 0; k + 3 < pts.length; k += 2) segs.push([CD.vecLL(pts[k + 1], pts[k]), CD.vecLL(pts[k + 3], pts[k + 2])]);
  const wr = (w + 1) * DEG;
  for (let c = 0; c < N; c++) {
    if (!p.mask[c] || p.cont[c] < 0.5) continue;
    const r = [VX[c], VY[c], VZ[c]];
    let best = 1e9;
    for (const [a, b] of segs) best = Math.min(best, segDist(r, a, b));
    if (best < wr) p.thick[c] = Math.min(CD.P.maxT, p.thick[c] + boost * (1 - best / wr) ** 0.8);
  }
}
function segDist(r, a, b) {
  // angular distance from r to the great-circle arc a-b
  const n = CD.norm(CD.cross(a, b));
  const s = CD.dot(r, n);
  const proj = CD.norm(CD.sub(r, CD.scale(n, s)));
  const ab = Math.acos(Math.min(1, CD.dot(a, b)));
  if (Math.acos(Math.min(1, CD.dot(a, proj))) + Math.acos(Math.min(1, CD.dot(proj, b))) <= ab + 1e-6) return Math.abs(Math.asin(Math.max(-1, Math.min(1, s))));
  return Math.min(Math.acos(Math.min(1, CD.dot(r, a))), Math.acos(Math.min(1, CD.dot(r, b))));
}

/* ---------------- Earth today ---------------- */
function buildEarthToday(world) {
  const noise = CD.makeNoise(7);
  const plates = world.plates = [];
  const blockOf = new Int16Array(N).fill(-1);
  const keys = Object.keys(BLOCKS).filter(k => k !== 'madagascar');
  const pid = {};
  for (const k of keys) {
    const b = BLOCKS[k], p = CD.makePlate(plates.length, b.name);
    p.hue = b.hue; p.key = k; pid[k] = p.id; plates.push(p);
    const shapes = k === 'africa' ? b.shapes.concat(['madagascar']) : b.shapes;
    const m = rasterize(shapes);
    if (k === 'eurasia') cutLakes(m);
    for (let c = 0; c < N; c++) if (m[c] && blockOf[c] < 0) blockOf[c] = p.id;
  }
  for (const p of plates) {
    const m = new Uint8Array(N); for (let c = 0; c < N; c++) if (blockOf[c] === p.id) m[c] = 1;
    layContinent(p, m, noise, 0);
  }
  for (const k in OCEAN_PLATES) {
    const o = OCEAN_PLATES[k], p = CD.makePlate(plates.length, o.name);
    p.hue = o.hue; p.key = k; pid[k] = p.id; plates.push(p);
  }
  // Ocean floor: the three ocean plates by outline, the rest to the nearest continent's plate.
  const own = new Int16Array(N).fill(-1);
  for (let c = 0; c < N; c++) if (blockOf[c] >= 0) own[c] = blockOf[c];
  for (const k of ['cocos', 'nazca', 'pacific']) {
    const poly = OCEAN_PLATES[k].poly;
    for (let c = 0; c < N; c++) if (own[c] < 0 && pip(poly, LONC[c], LATC[c])) own[c] = pid[k];
  }
  voronoiFill(own);
  for (const p of plates) { const mot = MOTIONS[p.key]; p.w = CD.omegaFromPole(mot[0], mot[1], mot[2]); }
  // Ages: distance from spreading ridges at each plate's speed.
  const ridge = new Uint8Array(N);
  for (let c = 0; c < N; c++) {
    for (const k of NB4(c)) {
      if (k < 0 || own[k] === own[c]) continue;
      const r = [VX[c], VY[c], VZ[c]], rk = [VX[k], VY[k], VZ[k]];
      const vrel = CD.sub(CD.velAt(plates[own[k]], r), CD.velAt(plates[own[c]], r));
      if (CD.dot(vrel, CD.sub(rk, r)) > 0) ridge[c] = 1;
    }
  }
  const oceanPass = new Uint8Array(N); for (let c = 0; c < N; c++) oceanPass[c] = blockOf[c] < 0 ? 1 : 0;
  const dr = bfsDist(ridge, oceanPass, 400);
  for (let c = 0; c < N; c++) {
    if (blockOf[c] >= 0) continue;
    const p = plates[own[c]];
    const sp = Math.max(18, Math.min(70, CD.len(CD.velAt(p, [VX[c], VY[c], VZ[c]]))));
    const age = Math.min(180, dr[c] < 1e8 ? 1.5 * dr[c] * CD.CELL_KM / sp : 150);
    p.mask[c] = 1; p.cont[c] = 0; p.thick[c] = CD.P.oceanT; p.born[c] = -age; p.vt[c] = 0;
  }
  shelf(plates, own, blockOf);
  for (const r of RANGES) for (const p of plates) if (p.cont) addRange(p, r);
  // Island arcs and volcanic islands stand a little proud.
  for (const p of plates) for (let c = 0; c < N; c++) if (p.mask[c] && p.cont[c] > 0.5) p.vt[c] = 0;
  world.owner.set(own);
  for (let c = 0; c < N; c++) world.lidx[c] = c;
  for (const [nm, lat, lon] of HOTSPOTS) CD.addHotspot(world, lat, lon, nm);
  seedHotspotTrails(world, 70);
  world.t = 0;
  CD.updateAreas(world);
  CD.setWaterForSea(world, 0);
  return world;
}
function voronoiFill(own) {
  const q = new Int32Array(N); let h = 0, t = 0;
  for (let c = 0; c < N; c++) if (own[c] >= 0) q[t++] = c;
  while (h < t) { const c = q[h++]; for (const k of NB4(c)) if (k >= 0 && own[k] < 0) { own[k] = own[c]; q[t++] = k; } }
}
/** A fringe of shallow shelf, about 1° wide, around every continent. */
function shelf(plates, own, blockOf) {
  const land = new Uint8Array(N); for (let c = 0; c < N; c++) land[c] = blockOf[c] >= 0 ? 1 : 0;
  const d = bfsDist(land, null, RES);
  for (let c = 0; c < N; c++) {
    if (blockOf[c] >= 0 || d[c] > RES) continue;
    const p = plates[own[c]];
    p.cont[c] = 0.62; p.thick[c] = 28;
  }
}
/** Lay down the trail a hotspot would have left over the last `myr` years at today's plate speeds. */
function seedHotspotTrails(world, myr) {
  for (const h of world.hotspots) {
    const p = world.plates[world.owner[h.cell]]; if (!p) continue;
    const r0 = [VX[h.cell], VY[h.cell], VZ[h.cell]];
    for (let a = 0; a <= myr; a += 0.5) {
      const q = CD.qaxis(p.w, CD.len(p.w) * a);
      const r = CD.len(p.w) > 1e-9 ? CD.qrot(q, r0) : r0;
      const c = CD.cellOf(r[0], r[1], r[2]);
      if (world.owner[c] !== p.id) break;
      const li = c;
      if (p.cont[li] > 0.5 || p.vh[li] > 0) continue;
      p.vh[li] = CD.P.volcMax * 0.85; p.vt[li] = -a;
    }
  }
}

/* ---------------- History: Pangaea to Pangaea Proxima ---------------- */
// Key times (Myr; negative = ago). Between keys each block turns smoothly (slerp).
const KEYS = [-250, -200, -170, -140, -120, -100, -80, -66, -50, -35, -20, 0, 50, 100, 150, 200, 250];
const lerpTable = (tab, t) => {
  if (t <= tab[0][0]) return tab[0].slice(1);
  for (let k = 0; k < tab.length - 1; k++) {
    const [t0, ...a] = tab[k], [t1, ...b] = tab[k + 1];
    if (t <= t1) { const u = (t - t0) / (t1 - t0); return a.map((x, i) => x + (b[i] - x) * u); }
  }
  return tab[tab.length - 1].slice(1);
};
// Closing fits: the rotation that puts a block back against its neighbour. `frac` of
// that rotation is applied (1 = closed up as in Pangaea, 0 = today, <0 = further apart).
const FITS = {
  // Found by fitting the outlines here (least overlap, most coastline in contact), starting from
  // published poles; South America lands within ~6° of Bullard et al.'s 1965 fit (44N 30.6W 57°).
  southAmerica: { pole: [38.55, -27.93, 60.95] },          // onto Africa
  northAmerica: { pole: [66.82, -24.95, 64.91] },          // onto Africa
  eurasia: { pole: [-86, -98.19, 36.77] },                 // onto North America
  arabia: { pole: [-37.7, -133.25, 7.87] },                // onto Africa (closes the Red Sea)
  madagascar: { pole: [-0.55, -111.82, 11.23] },           // onto Africa (against Somalia and Kenya)
  antarctica: { pole: [-67.63, -9.49, 65.8] },             // onto Africa
  india: { pole: [-21.05, 105.39, 85.34] },                  // onto Africa, between Madagascar and Antarctica
  australia: { pole: [13.47, -62.81, 32.6] },             // onto Antarctica
};
const HIST = {
  africa: { abs: [[-250, -14, 12, -25], [-200, -12, 13, -22], [-150, -9, 15, -16], [-100, -6, 16, -10], [-66, -4, 17, -7], [-35, -1, 18, -3], [0, null], [50, 6, 21, 5], [100, 10, 22, 9], [150, 13, 22, 12], [250, 17, 20, 18]] },
  northAmerica: { parent: 'africa', frac: [[-250, 1], [-195, 1], [-170, 0.9], [-140, 0.74], [-120, 0.62], [-100, 0.52], [-80, 0.42], [-66, 0.35], [-50, 0.26], [-35, 0.18], [-20, 0.09], [0, 0], [50, -0.15], [100, -0.1], [150, 0.25], [200, 0.6], [250, 0.92]] },
  southAmerica: { parent: 'africa', frac: [[-250, 1], [-135, 1], [-120, 0.88], [-100, 0.7], [-80, 0.52], [-66, 0.42], [-50, 0.32], [-35, 0.22], [-20, 0.11], [0, 0], [50, -0.18], [100, -0.15], [150, 0.25], [200, 0.62], [250, 0.93]] },
  eurasia: { parent: 'northAmerica', frac: [[-250, 1], [-62, 1], [-50, 0.78], [-35, 0.52], [-20, 0.28], [0, 0]], future: 'fixed' },
  arabia: { parent: 'africa', frac: [[-250, 1], [-30, 1], [-20, 0.6], [0, 0], [50, -1.4], [100, -2.0], [250, -2.4]] },
  madagascar: { parent: 'africa', frac: [[-250, 1], [-165, 1], [-140, 0.45], [-120, 0], [250, 0]] },
  antarctica: { parent: 'africa', frac: [[-250, 1], [-180, 1], [-150, 0.75], [-120, 0.45], [-100, 0.3], [-66, 0.18], [-35, 0.08], [0, 0]], future: [[0, -82, 45, 0], [50, -80, 48, 4], [100, -76, 55, 10], [150, -70, 65, 15], [250, -60, 80, 22]] },
  australia: { parent: 'antarctica', frac: [[-250, 1], [-85, 1], [-66, 0.95], [-50, 0.85], [-35, 0.6], [-20, 0.32], [0, 0], [50, -0.42], [100, -0.66], [150, -0.8], [250, -0.95]] },
  india: { parent: 'africa', frac: [[-250, 1], [-130, 1], [-95, 0.9]], abs: [[-80, -28, 62, -38], [-66, -19, 63, -27], [-50, -2, 72, -12], [-35, 7, 76, -6], [-20, 14, 78, -3], [0, null], [50, 25, 80, 2], [250, 30, 84, 6]] },
};

/** Present-day centroid (unit vector) of a block. */
function centroidOf(mask) { let x = 0, y = 0, z = 0; for (let c = 0; c < N; c++) if (mask[c]) { const a = CD.AREA[c]; x += VX[c] * a; y += VY[c] * a; z += VZ[c] * a; } return CD.norm([x, y, z]); }
function qFromC(c0, lat, lon, spinDeg) {
  const tgt = CD.vecLL(lat, lon);
  return CD.qmul(CD.qaxis(tgt, spinDeg * DEG), CD.qbetween(c0, tgt));
}
function qFit(fit, c0) {
  if (fit.pole) return CD.qaxis(CD.vecLL(fit.pole[0], fit.pole[1]), fit.pole[2] * DEG);
  return qFromC(c0, fit.c[0], fit.c[1], fit.c[2]);
}
const qPow = (q, f) => CD.qslerp([1, 0, 0, 0], q, f);   // works for f outside 0..1 too
function qPowX(q, f) {
  // slerp extrapolates poorly; build from the axis-angle directly
  let w = q[0]; let v = [q[1], q[2], q[3]];
  if (w < 0) { w = -w; v = v.map(x => -x); }
  const s = CD.len(v); if (s < 1e-12) return [1, 0, 0, 0];
  const ang = 2 * Math.atan2(s, w);
  return CD.qaxis(v, ang * f);
}

/** Absolute rotation of each block at each key time. */
function historyKeyframes(centroids) {
  const out = {};
  const absAt = (k, t, memo) => {
    const key = k + '@' + t;
    if (memo[key]) return memo[key];
    const h = HIST[k];
    let q;
    const inAbs = h.abs && t >= h.abs[0][0];
    if (k === 'africa' || inAbs) {
      const [lat, lon, spin] = lerpTable(h.abs.map(r => r[1] === null ? [r[0], ...CD.llVec(centroids[k]), 0] : r), t);
      q = qFromC(centroids[k], lat, lon, spin);
    } else if (t > 0 && h.future === 'fixed') {
      q = [1, 0, 0, 0];
    } else if (t > 0 && Array.isArray(h.future)) {
      const [lat, lon, spin] = lerpTable(h.future, t);
      q = qFromC(centroids[k], lat, lon, spin);
    } else {
      const [f] = lerpTable(h.frac, t);
      const fit = qFit(FITS[k], centroids[k]);
      const rel = FITS[k].pole ? qPowX(fit, f) : CD.qslerp([1, 0, 0, 0], fit, Math.max(0, Math.min(1, f)));
      q = CD.qmul(absAt(h.parent, t, memo), rel);
    }
    memo[key] = CD.qnorm(q);
    return memo[key];
  };
  for (const t of KEYS) {
    const memo = {};
    for (const k in HIST) (out[k] = out[k] || []).push([t, absAt(k, t, memo)]);
  }
  return out;
}
function slerpKeys(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let k = 0; k < keys.length - 1; k++) {
    if (t <= keys[k + 1][0]) {
      const u = (t - keys[k][0]) / (keys[k + 1][0] - keys[k][0]);
      // ease within each segment's ends a little less than linear for smooth turns
      return CD.qslerp(keys[k][1], keys[k + 1][1], u);
    }
  }
  return keys[keys.length - 1][1];
}

const ERAS = [
  [-250, 'Pangaea', 'One supercontinent, one world ocean (Panthalassa). The Tethys Sea cuts in from the east. The Central Pangean Mountains run down the middle, where older continents collided.'],
  [-200, 'Pangaea starts to split', 'A rift opens between North America and Africa. Flood basalts pour out along it, and the Central Atlantic is born.'],
  [-170, 'Gondwana breaks up', 'East Gondwana (Antarctica, India, Australia, Madagascar) pulls away from Africa.'],
  [-135, 'The South Atlantic unzips', 'South America and Africa rift apart from the south, like a zip.'],
  [-100, 'India breaks free', 'India leaves Madagascar and races north at up to 15 cm a year, its ocean floor sinking under Asia ahead of it.'],
  [-66, 'Deccan Traps', 'India passes over the Réunion hotspot: vast lava floods, around the time an asteroid ends the age of dinosaurs.'],
  [-50, 'India meets Asia', 'The ocean between them is gone. Continental crust can’t sink, so it stacks up: the Himalaya and Tibet begin to rise.'],
  [-35, 'Antarctica alone', 'Australia and South America let go of Antarctica. A current circles it and it freezes over.'],
  [-20, 'The Red Sea opens', 'Arabia peels off Africa and rams into Iran, raising the Zagros.'],
  [0, 'Today', 'The Atlantic is still widening by a few cm a year; the Pacific is shrinking, ringed by trenches and volcanoes (the Ring of Fire).'],
  [50, 'The Mediterranean closes', 'Africa drives into Europe; Australia reaches Southeast Asia. (From here on it’s a forecast, and forecasts disagree.)'],
  [100, 'The Atlantic turns', 'In this forecast, trenches start along the Atlantic’s edges and the ocean begins to close.'],
  [250, 'Pangaea Proxima', 'The Americas swing back into Africa: a new supercontinent, one of several possible futures.'],
];

function buildHistory(world) {
  const noise = CD.makeNoise(11);
  const plates = world.plates = [];
  const t0 = -250;
  const centroids = {}, masks = {};
  for (const k in HIST) {
    const b = BLOCKS[k];
    const m = rasterize(k === 'india' ? b.shapes.concat(['greaterIndia']) : b.shapes);
    if (k === 'eurasia') cutLakes(m);
    masks[k] = m;
    centroids[k] = centroidOf(rasterize(b.shapes));
  }
  // Greater India is thin, stretched margin crust.
  const gi = rasterize(['greaterIndia']);
  // Eurasia keeps Tibet: Greater India will collide with it and thicken it.
  const keys = historyKeyframes(centroids);
  world.history = { keys, eras: ERAS, start: -250, end: 250 };
  const order = Object.keys(HIST);
  for (const k of order) {
    const p = CD.makePlate(plates.length, BLOCKS[k].name);
    p.hue = BLOCKS[k].hue; p.key = k; plates.push(p);
    CD.setQ(p, slerpKeys(keys[k], t0));
    layContinent(p, masks[k], noise, t0);
    if (k === 'india') for (let c = 0; c < N; c++) if (gi[c]) { p.thick[c] = 30 + CD.fbm(noise, VX[c], VY[c], VZ[c], 3, 3) * 2; p.cont[c] = 0.8; }
  }
  // Panthalassa: the world ocean, still in the mantle frame.
  const pan = CD.makePlate(plates.length, 'Panthalassa');
  pan.hue = 215; pan.key = 'panthalassa'; plates.push(pan);
  // Who covers each cell at 250 Ma.
  const own = new Int16Array(N).fill(-1), contOwn = new Int16Array(N).fill(-1);
  for (let c = 0; c < N; c++) {
    for (const p of plates) {
      if (p === pan) continue;
      const li = CD.localCell(p, c);
      if (p.mask[li]) { own[c] = p.id; contOwn[c] = p.id; break; }
    }
  }
  // Ocean within ~1500 km of a continent rides with it; the rest is Panthalassa.
  const src = new Uint8Array(N); for (let c = 0; c < N; c++) src[c] = contOwn[c] >= 0 ? 1 : 0;
  const dist = bfsDist(src, null, 14 * RES);
  const q = new Int32Array(N); let h = 0, t = 0;
  for (let c = 0; c < N; c++) if (own[c] >= 0) q[t++] = c;
  while (h < t) { const c = q[h++]; for (const k of NB4(c)) if (k >= 0 && own[k] < 0 && dist[k] <= 13 * RES) { own[k] = own[c]; q[t++] = k; } }
  for (let c = 0; c < N; c++) if (own[c] < 0) own[c] = pan.id;
  for (let c = 0; c < N; c++) {
    if (contOwn[c] >= 0) continue;
    const p = plates[own[c]], li = CD.localCell(p, c);
    const n = CD.fbm(noise, VX[c] + 3, VY[c], VZ[c], 3, 2);
    const age = Math.max(5, (p === pan ? 110 : 70) + n * 70 + Math.min(dist[c] / RES, 13) * 3);
    p.mask[li] = 1; p.cont[li] = 0; p.thick[li] = CD.P.oceanT; p.born[li] = t0 - age; p.vt[li] = t0;
    if (dist[c] <= RES) { p.cont[li] = 0.6; p.thick[li] = 27; }
  }
  // The Central Pangean Mountains: old sutures where blocks touch at 250 Ma.
  for (let c = 0; c < N; c++) {
    if (contOwn[c] < 0) continue;
    let mix = false;
    const i = c % W, j = (c - i) / W;
    for (let dj = -2 * RES; dj <= 2 * RES && !mix; dj++) for (let di = -2 * RES; di <= 2 * RES; di++) {
      const jj = j + dj; if (jj < 0 || jj >= H) continue;
      const k = jj * W + (i + di + W) % W;
      if (contOwn[k] >= 0 && contOwn[k] !== contOwn[c]) { mix = true; break; }
    }
    if (mix) { const p = plates[contOwn[c]], li = CD.localCell(p, c); p.thick[li] = Math.min(60, p.thick[li] + 9); }
  }
  // Mend the cells the rotated grids skipped.
  for (const p of plates) for (let pass = 0; pass < 2; pass++) for (let li = 0; li < N; li++) if (!p.mask[li]) { /* holes heal on demand during the run */ }
  world.t = t0;
  CD.rebuildOwnership(world);
  for (const [nm, lat, lon] of HOTSPOTS) CD.addHotspot(world, lat, lon, nm);
  const byKey = {}; for (const p of plates) byKey[p.key] = p;
  world.kinematic = (p, tt) => {
    if (p.key === 'panthalassa' || !keys[p.key]) return p.q;
    return slerpKeys(keys[p.key], tt);
  };
  // Sea level through time: roughly the long-term curve from Haq et al. (1987) and
  // Müller et al. (2008), in km. High in the Cretaceous, when young ridges were many.
  const SEA = [[-250, 0.02], [-200, 0.04], [-170, 0.06], [-150, 0.1], [-120, 0.14], [-100, 0.2], [-90, 0.24], [-80, 0.2], [-66, 0.15], [-50, 0.12], [-35, 0.06], [-20, 0.04], [-10, 0.02], [0, 0], [250, 0]];
  world.seaCurve = (tt) => lerpTable(SEA, tt)[0];
  CD.setWaterForSea(world, 0);
  return world;
}

/* ---------------- Random worlds ---------------- */
function buildRandom(world, seed, opts) {
  opts = opts || {};
  const rng = CD.mulberry32(seed), noise = CD.makeNoise(seed ^ 0x5bd1e995), warp = CD.makeNoise(seed ^ 0x1234567);
  const plates = world.plates = [];
  const nP = opts.plates || 7 + Math.floor(rng() * 4);
  const centers = [];
  while (centers.length < nP) {
    const z = rng() * 2 - 1, a = rng() * Math.PI * 2, s = Math.sqrt(1 - z * z);
    const v = [s * Math.cos(a), s * Math.sin(a), z];
    if (centers.every(o => CD.dot(o.v, v) < Math.cos(0.55))) centers.push({ v, wgt: 0.8 + rng() * 0.5 });
  }
  const own = new Int16Array(N);
  for (let c = 0; c < N; c++) {
    const wx = CD.fbm(warp, VX[c], VY[c], VZ[c], 3, 2.2) * 0.32, wy = CD.fbm(warp, VX[c] + 7, VY[c], VZ[c], 3, 2.2) * 0.32, wz = CD.fbm(warp, VX[c], VY[c] + 7, VZ[c], 3, 2.2) * 0.32;
    const r = CD.norm([VX[c] + wx, VY[c] + wy, VZ[c] + wz]);
    let best = 0, bd = 1e9;
    for (let k = 0; k < nP; k++) { const d = Math.acos(Math.max(-1, Math.min(1, CD.dot(r, centers[k].v)))) * centers[k].wgt; if (d < bd) { bd = d; best = k; } }
    own[c] = best;
  }
  for (let k = 0; k < nP; k++) { const p = CD.makePlate(k, 'Plate ' + String.fromCharCode(65 + k)); p.hue = (k * 137 + 20) % 360; plates.push(p); }
  // Continents: a few blobs plus noise, tuned to cover ~30% of the globe.
  const nC = opts.continents || 3 + Math.floor(rng() * 3);
  const cores = [];
  for (let k = 0; k < nC; k++) { const z = rng() * 1.6 - 0.8, a = rng() * Math.PI * 2, s = Math.sqrt(1 - z * z); cores.push({ v: [s * Math.cos(a), s * Math.sin(a), z], size: 0.35 + rng() * 0.3 }); }
  const field = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    let f = 0;
    for (const co of cores) { const d = Math.acos(Math.max(-1, Math.min(1, VX[c] * co.v[0] + VY[c] * co.v[1] + VZ[c] * co.v[2]))) / co.size; f += Math.exp(-d * d); }
    field[c] = f + CD.fbm(noise, VX[c], VY[c], VZ[c], 5, 2.5) * 0.9;
  }
  const sorted = Array.from(field).sort((a, b) => b - a);
  const thr = sorted[Math.floor(N * (opts.land || 0.3))];
  const land = new Uint8Array(N); for (let c = 0; c < N; c++) land[c] = field[c] > thr ? 1 : 0;
  // drop specks
  for (let c = 0; c < N; c++) if (land[c]) { let n = 0; for (const k of NB4(c)) if (k >= 0 && land[k]) n++; if (n === 0) land[c] = 0; }
  for (const p of plates) {
    const m = new Uint8Array(N); for (let c = 0; c < N; c++) if (land[c] && own[c] === p.id) m[c] = 1;
    layContinent(p, m, noise, 0);
  }
  const blockOf = new Int16Array(N).fill(-1); for (let c = 0; c < N; c++) if (land[c]) blockOf[c] = own[c];
  for (let c = 0; c < N; c++) {
    if (land[c]) continue;
    const p = plates[own[c]];
    const age = 25 + (CD.fbm(noise, VX[c] + 5, VY[c] - 3, VZ[c], 3, 2) * 0.5 + 0.5) * 120;
    p.mask[c] = 1; p.cont[c] = 0; p.thick[c] = CD.P.oceanT; p.born[c] = -age; p.vt[c] = 0;
  }
  shelf(plates, own, blockOf);
  // A few old ranges.
  for (let k = 0; k < 3; k++) {
    const a = cores[Math.floor(rng() * cores.length)].v;
    const lat0 = CD.llVec(a)[0] + (rng() - 0.5) * 20, lon0 = CD.llVec(a)[1] + (rng() - 0.5) * 20;
    const ang = rng() * Math.PI, L = 8 + rng() * 12;
    const spec = [6 + rng() * 10, 1 + rng() * 1.5, lon0, lat0, lon0 + Math.cos(ang) * L, lat0 + Math.sin(ang) * L * 0.7];
    for (const p of plates) addRange(p, spec);
  }
  if (opts.moving) for (const p of plates) {
    const z = rng() * 2 - 1, a = rng() * Math.PI * 2, s = Math.sqrt(1 - z * z);
    p.w = CD.scale([s * Math.cos(a), s * Math.sin(a), z], (0.15 + rng() * 0.5) * DEG);
  }
  world.owner.set(own);
  for (let c = 0; c < N; c++) world.lidx[c] = c;
  world.t = 0;
  CD.updateAreas(world);
  CD.setWaterForSea(world, 0);
  return world;
}

/** Pangaea as a still sandbox: the 250 Ma world with nothing moving yet. */
function buildPangaea(world) {
  buildHistory(world);
  world.kinematic = null; world.seaCurve = null;
  for (const p of world.plates) p.w = [0, 0, 0];
  world.history = null;
  world.t = 0;
  // ocean ages were relative to -250
  for (const p of world.plates) for (let li = 0; li < N; li++) if (p.mask[li]) { p.born[li] += 250; p.vt[li] += 250; }
  CD.setWaterForSea(world, 0);
  return world;
}

const api = { SHAPES, BLOCKS, HOTSPOTS, ERAS, KEYS, buildEarthToday, buildHistory, buildRandom, buildPangaea, rasterize, pip, bfsDist, NB4 };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CDW = api;
})(typeof self !== 'undefined' ? self : this);

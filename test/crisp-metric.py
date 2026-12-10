# Edge sharpness of crops of test/crisp-shots.mjs pictures: python3 test/crisp-metric.py beforeDir afterDir outDir
#   Per crop: the mean of the steepest 5 % of 1 px luminance steps over the crop's luminance range ( 0.2 .. 99.8 percentile ), as
#   test/sharpness.mjs measures the screens: 1 is a hard edge, lower is softer. Writes each crop of both runs side by side at 100 %
#   ( before left, after right ) and prints a table.
import json
import sys

import numpy as np
from PIL import Image

# view -> [ ( name, ( x0, y0, x1, y1 ) device px of the 2880 x 1800 picture ) ]
CROPS = {
	'seated': [ ( 'console', ( 1100, 1250, 1900, 1800 ) ), ( 'cabin edges', ( 0, 1050, 1000, 1550 ) ), ( 'window frame', ( 300, 450, 1200, 1100 ) ) ],
	'bridge': [ ( 'cabin', ( 0, 900, 1400, 1800 ) ), ( 'console', ( 1400, 900, 2880, 1800 ) ) ],
	'table': [ ( 'rail buttons', ( 0, 1380, 1400, 1620 ) ), ( 'galaxy points', ( 900, 100, 2000, 1100 ) ), ( 'labels', ( 1900, 380, 2500, 900 ) ) ],
	'aft': [ ( 'aft deck', ( 0, 700, 2880, 1800 ) ) ],
	'chase': [ ( 'hull', ( 900, 800, 2000, 1500 ) ), ( 'stars', ( 1800, 0, 2880, 600 ) ) ],
	'system': [ ( 'hull', ( 900, 800, 2000, 1500 ) ), ( 'stars', ( 1800, 0, 2880, 600 ) ) ],
}

def sharp( im ):
	a = np.asarray( im.convert( 'RGB' ), dtype = np.float32 ) / 255.0
	L = a @ np.array( [ 0.2126, 0.7152, 0.0722 ], dtype = np.float32 )
	lo, hi = np.percentile( L, [ 0.2, 99.8 ] )
	rng = max( hi - lo, 1e-3 )
	d = np.concatenate( [ np.abs( np.diff( L, axis = 0 ) ).ravel(), np.abs( np.diff( L, axis = 1 ) ).ravel() ] )
	k = max( 1, int( d.size * 0.05 ) )
	top = np.partition( d, d.size - k )[ d.size - k: ]
	return float( top.mean() / rng )

bdir, adir, odir = sys.argv[ 1 : 4 ]
rows = []
for view, crops in CROPS.items():
	try:
		B = Image.open( f'{ bdir }/{ view }.png' ); A = Image.open( f'{ adir }/{ view }.png' )
	except FileNotFoundError:
		continue
	for name, box in crops:
		b, a = B.crop( box ), A.crop( box )
		sb, sa = sharp( b ), sharp( a )
		w, h = b.size
		c = Image.new( 'RGB', ( w * 2 + 8, h ), ( 255, 255, 255 ) )
		c.paste( b, ( 0, 0 ) ); c.paste( a, ( w + 8, 0 ) )
		f = f'{ odir }/{ view }_{ name.replace( " ", "-" ) }.png'
		c.save( f )
		rows.append( { 'view': view, 'crop': name, 'before': round( sb, 3 ), 'after': round( sa, 3 ), 'file': f } )
for r in rows:
	print( f"{ r[ 'view' ]:8s} { r[ 'crop' ]:14s} before { r[ 'before' ]:.3f}  after { r[ 'after' ]:.3f}  { r[ 'file' ] }" )
with open( f'{ odir }/sharpness.json', 'w' ) as fh:
	json.dump( rows, fh, indent = 1 )

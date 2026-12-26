#!/bin/bash
# Renders the picture and adds the instrumental soundtrack.
# Needs node with playwright, python3 with numpy, and ffmpeg.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p work
python3 timing.py             # works out which moment of the scene each frame shows
node render.cjs 3            # draws 3,618 frames, kept in work/p (delete that folder after changing the scene or timing)
v="-c:v libx264 -preset medium -profile:v high -b:v 475k -maxrate 3500k -bufsize 7000k -x264-params aq-mode=3:deblock=-1,-1 -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv -passlogfile work/pass"
in="-v error -y -r 30 -f concat -safe 0 -i work/p/list.txt"
ffmpeg $in $v -pass 1 -an -f mp4 /dev/null
ffmpeg $in $v -pass 2 -an oversaid-film-silent.mp4
ffmpeg -v error -y -i oversaid-film-silent.mp4 -i oversaid-soundtrack.flac -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 168k -metadata title="Oversaid" -movflags +faststart oversaid-film.mp4

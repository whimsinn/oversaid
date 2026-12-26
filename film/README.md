# The Oversaid film

2 minutes (120.6 seconds), 1920x1080, 30 frames a second. The posts are fictional and the review in it is the app's scripted example.

| File | What it is |
|---|---|
| `oversaid-film.mp4` | The finished film |
| `oversaid-film-silent.mp4` | The same picture with no sound |
| `oversaid-soundtrack.flac` | The soundtrack on its own, full quality |
| `timing.py` | How long each line stays on screen |
| `scene/` | The picture: city, words and captured app panels |
| `render.cjs`, `build.sh` | Draw every frame and build the film |
| `capture-ui.cjs` | Captures the app panels again after an app change |

The original guitar instrumental was generated for this film with OpenAI Sound and edited to fit the picture. You can copy, adapt and redistribute the film and its soundtrack under the [MIT license](../LICENSE). The bundled fonts retain their [own licenses](../public/third-party-notices.txt).

## Rebuild the film

Install FFmpeg, Python 3 with NumPy, and Node.js. From this directory, run the following in Bash. The render uses the captured panels in `scene/ui/` and the lossless track in `oversaid-soundtrack.flac`.

    npm install --no-save --package-lock=false playwright
    npx playwright install chromium
    bash build.sh

## Put new sound on it

Make a track of 120.6 seconds, save it here as `new-sound.wav`, then run:

    ffmpeg -i oversaid-film-silent.mp4 -i new-sound.wav -c:v copy -c:a aac -b:a 160k -t 120.6 oversaid-film-new.mp4

Moments to hit, in seconds: posts appear at 10.3, 21.6, 34.7 and 47.6. Their clues light up at 16.7, 28.6, 41.8 and 56.1.
The tram stop scene starts at 60.9, the bright room at 67.5, the app at 77.7, the edit at 97.7,
the city lights return at 105.6 and the end card is at 112.6.

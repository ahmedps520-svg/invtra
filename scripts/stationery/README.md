# Stationery artwork tools

These scripts make the artwork behind INVTRA's painted designs (`public/stationery/*.jpg`) and the
generated collection's data (`src/lib/themes/collection-*.ts`). They are not part of the app build;
run them by hand when designs change. Python 3 with `numpy`, `scipy` and `Pillow` is needed.

All paths are relative to a working folder that holds `artdata/` (downloads, cut-outs, recipes),
which is deliberately not committed: the source illustrations are public domain and listed with
their links in `public/stationery/CREDITS.md`.

| Step | Script | What it does |
| --- | --- | --- |
| Find | `ov.py` | Searches Openverse for CC0 / public-domain images and makes a contact sheet. |
| Fetch | `dl.py` | Downloads chosen results and records their credits. |
| Cut out | `cut.py` | Removes the old paper, captions and stamps, and makes a transparent cut-out. |
| Ornament | `gold.py` | Draws gold-foil lanterns, crescents, stars, arches, geometric bands, skylines and clouds; shaded balloons, bunting, confetti, laurels, graduation caps, bows, crowns, hearts, henna rosettes and paisleys, and watercolour rainbows. |
| Lay out | `recipes.py` | The 27 hand-arranged designs. |
| Lay out | `gen.py` | The first collection (weddings, newborns, Ramadan): templates × flower families × papers per occasion, auto-fitted so nothing covers the text or the QR. |
| Lay out | `gen3.py` | The second collection (children's and grown-ups' birthdays, baby showers, newborns, aqiqah, graduation, henna, corporate, engagements, gatherings): painted objects, animals and ornament in their own layouts, on top of `gen.py`. |
| Compose | `compose.py` | Prints a recipe onto paper (1080 × 1350 JPEG, optional 360 × 450 thumbnail). |
| Premium | `premium.py` | Marks about a third of the collection Premium (stable per design). |
| Check | `qa.py` | Flags designs whose text lands on artwork (compares card renders with and without text). |
| Publish | `emit.py` | Writes both collections' keys, rows and English/Arabic names into the app and copies the artwork. |
| Studio | `studio.py` | Writes Studio's pieces, their soft paper outlines and every design as layers (`public/studio`). |
| Dark paper | `darkback.py` | Makes each painted piece's backing for dark paper and photos (`public/studio/d`): the piece itself, open between its stems. |
| Dark paper | `darkfix.py` | Puts those backings into the finished pictures of the designs on dark paper, so no white shows between stems. |

Typical run for the collection:

```sh
python3 gen.py 110 1          # first collection: 110 designs per occasion
python3 premium.py
for r in artdata/recipes2/*.json; do k=$(basename "$r" .json); python3 compose.py "$r" artdata/cut "artdata/out2/$k.jpg" --thumb "artdata/thumb2/$k.jpg"; done
python3 gen3.py 1             # second collection; artdata/existing-names.json lists the keys and EN/AR names of every other design, to stay unique
for r in artdata/recipes3/*.json; do k=$(basename "$r" .json); python3 compose.py "$r" artdata/cut "artdata/out3/$k.jpg" --thumb "artdata/thumb3/$k.jpg"; done
python3 emit.py /path/to/invtra
python3 studio.py             # then, for the designs on dark paper:
python3 darkback.py /path/to/invtra
python3 darkfix.py /path/to/invtra /path/to/invtra/public/stationery
```

`darkback.py` and `darkfix.py` need only the app's own files, not `artdata/`. Look at every new piece
on dark paper: where the rule mistakes a white petal for a gap (or the other way round), add the spot
to `KEEP` or `OPEN` at the top of `darkback.py`.

Then render every design through the card engine, run `qa.py`, and run the test suite (every design
must render in English, Arabic and bilingual with a scannable QR code). Bump `ART_VERSION` in
`src/lib/themes/stationery.ts` and `SAMPLE_VERSION` in `src/lib/marketing/samples.ts` when existing
artwork changes, so browsers fetch the new files.

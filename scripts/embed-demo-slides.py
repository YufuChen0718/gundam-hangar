#!/usr/bin/env python3
"""
Embed demo-60s.mp4 onto the "Live demo" slide of final-slides.pptx to create a
gitignored presentation copy: docs/results/video-raw/final/final-slides-present.pptx.

Usage:
  uv run --with python-pptx python3 scripts/embed-demo-slides.py \
      [--slides website/final-slides.pptx] \
      [--video docs/results/video-raw/final/demo-60s.mp4] \
      [--poster docs/results/video-raw/final/thumbs/demo60-poster.png] \
      [--out docs/results/video-raw/final/final-slides-present.pptx]
"""

import argparse
import os
import subprocess
import tempfile
import zipfile
from pathlib import Path

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.oxml import parse_xml
from pptx.oxml.ns import nsdecls
from pptx.util import Inches


def resolve_base_slides(slides_arg: str) -> tuple[Path, Path | None]:
    """Return (path_to_open, temp_file_to_cleanup_or_None)."""
    p = Path(slides_arg)
    if p.is_file():
        return p, None
    # Fallback: read from the final/slides branch without touching the working tree
    tmp = tempfile.NamedTemporaryFile(suffix=".pptx", delete=False)
    tmp.close()
    try:
        data = subprocess.check_output(
            ["arch", "-arm64", "git", "show", f"final/slides:{slides_arg}"]
        )
        Path(tmp.name).write_bytes(data)
        return Path(tmp.name), Path(tmp.name)
    except Exception as exc:
        Path(tmp.name).unlink(missing_ok=True)
        raise FileNotFoundError(
            f"Could not find {slides_arg} on disk or on branch final/slides: {exc}"
        ) from exc


def add_click_to_play_timing(slide, movie_spid: int) -> None:
    """Ensure the embedded movie plays on click in both PowerPoint and Keynote."""
    sld = slide._element
    # Remove any existing <p:timing> so we replace it cleanly
    for existing in list(sld.findall("{http://schemas.openxmlformats.org/presentationml/2006/main}timing")):
        sld.remove(existing)

    timing_xml = f"""
    <p:timing {nsdecls("p", "a")}>
      <p:tnLst>
        <p:par>
          <p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">
            <p:childTnLst>
              <p:seq concurrent="1" nextAc="seek">
                <p:cTn id="2" dur="indefinite" nodeType="mainSeq">
                  <p:childTnLst>
                    <p:par>
                      <p:cTn id="3" fill="hold">
                        <p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>
                        <p:childTnLst>
                          <p:par>
                            <p:cTn id="4" fill="hold">
                              <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                              <p:childTnLst>
                                <p:par>
                                  <p:cTn id="5" presetID="1" presetClass="mediacall" presetSubtype="0"
                                         fill="hold" nodeType="clickEffect">
                                    <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                                    <p:childTnLst>
                                      <p:cmd type="call" cmd="playFrom(0.0)">
                                        <p:cBhvr>
                                          <p:cTn id="6" dur="1" fill="hold"/>
                                          <p:tgtEl><p:spTgt spid="{movie_spid}"/></p:tgtEl>
                                        </p:cBhvr>
                                      </p:cmd>
                                    </p:childTnLst>
                                  </p:cTn>
                                </p:par>
                              </p:childTnLst>
                            </p:cTn>
                          </p:par>
                        </p:childTnLst>
                      </p:cTn>
                    </p:par>
                  </p:childTnLst>
                </p:cTn>
                <p:prevCondLst>
                  <p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond>
                </p:prevCondLst>
                <p:nextCondLst>
                  <p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond>
                </p:nextCondLst>
              </p:seq>
              <p:video>
                <p:cMediaNode mute="1" vol="0">
                  <p:cTn id="7" fill="hold" display="0">
                    <p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>
                  </p:cTn>
                  <p:tgtEl><p:spTgt spid="{movie_spid}"/></p:tgtEl>
                </p:cMediaNode>
              </p:video>
            </p:childTnLst>
          </p:cTn>
        </p:par>
      </p:tnLst>
    </p:timing>
    """
    sld.append(parse_xml(timing_xml))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--slides", default="website/final-slides.pptx")
    ap.add_argument("--video", default="docs/results/video-raw/final/demo-60s.mp4")
    ap.add_argument("--poster", default="docs/results/video-raw/final/thumbs/demo60-poster.png")
    ap.add_argument("--out", default="docs/results/video-raw/final/final-slides-present.pptx")
    args = ap.parse_args()

    video_path = Path(args.video)
    poster_path = Path(args.poster)
    out_path = Path(args.out)
    assert video_path.is_file(), f"Missing video: {video_path}"
    assert poster_path.is_file(), f"Missing poster frame: {poster_path}"

    base_path, tmp_cleanup = resolve_base_slides(args.slides)
    try:
        prs = Presentation(str(base_path))
        target_slide = None
        target_idx = -1
        for idx, slide in enumerate(prs.slides, 1):
            for sh in slide.shapes:
                if sh.has_text_frame and "live demo" in sh.text_frame.text.lower():
                    target_slide = slide
                    target_idx = idx
                    break
            if target_slide is not None:
                break

        if target_slide is None:
            raise RuntimeError('Could not find a "Live demo" slide in presentation')

        # Remove the left static preview picture (keep QR code on the right at x > 7 in)
        removed = 0
        for sh in list(target_slide.shapes):
            if sh.shape_type == MSO_SHAPE_TYPE.PICTURE and sh.left.inches < 7.0:
                sp = sh._element
                sp.getparent().remove(sp)
                removed += 1

        # Place crisp 16:9 embedded video aligned with left margin (0.875 in) and QR vertical center
        vid_w = Inches(6.95)
        vid_h = Inches(6.95 * 9.0 / 16.0)
        vid_left = Inches(0.875)
        vid_top = Inches(1.848)

        movie = target_slide.shapes.add_movie(
            str(video_path),
            vid_left,
            vid_top,
            vid_w,
            vid_h,
            poster_frame_image=str(poster_path),
            mime_type="video/mp4",
        )
        add_click_to_play_timing(target_slide, movie.shape_id)

        out_path.parent.mkdir(parents=True, exist_ok=True)
        prs.save(str(out_path))

        # Verify embedded media inside saved pptx zip
        with zipfile.ZipFile(out_path, "r") as zf:
            media_files = [n for n in zf.namelist() if n.startswith("ppt/media/") and n.endswith(".mp4")]
            assert media_files, "No .mp4 embedded inside ppt/media/!"
            media_size = zf.getinfo(media_files[0]).file_size

        print(
            f"Embedded {video_path.name} ({media_size:,} B) into Slide {target_idx} "
            f"(replaced {removed} static preview) -> {out_path} ({out_path.stat().st_size:,} B)"
        )
    finally:
        if tmp_cleanup is not None:
            tmp_cleanup.unlink(missing_ok=True)


if __name__ == "__main__":
    main()

# Builds a 9:16 slideshow MP4 from January 2027 flyers + epic-background.wav
# Requires ffmpeg installed and available in PATH.
# Run from repo root:
#   powershell -ExecutionPolicy Bypass -File .\homeautomate\public\videos\make-promo-video.ps1

$ErrorActionPreference = "Stop"
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$flyers = Resolve-Path "$dir\..\images\marketing\january\preyone-home-jan-*-2027.png" | Sort-Object Path
if ($flyers.Count -eq 0) { throw "No flyer PNGs found." }

$list = Join-Path $dir "frames.txt"
$lines = @()
foreach ($f in $flyers) {
  $p = $f.Path.Replace('\','/').Replace("'","'\''")
  $lines += "file '$p'"
  $lines += "duration 2"
}
# repeat last frame
$last = $flyers[-1].Path.Replace('\','/').Replace("'","'\''")
$lines += "file '$last'"
Set-Content -Path $list -Value $lines -Encoding ASCII

$audio = Join-Path $dir "epic-background.wav"
$out = Join-Path $dir "preyone-home-january-2027-promo.mp4"

ffmpeg -y -f concat -safe 0 -i $list -i $audio -vf "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,format=yuv420p" -c:v libx264 -r 30 -pix_fmt yuv420p -c:a aac -b:a 192k -shortest $out
Write-Host "Created $out"

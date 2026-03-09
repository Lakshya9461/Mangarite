Add-Type -AssemblyName System.Drawing

$sourcePath = "G:\pet projects\extensions\Mangarite\icon.png"
$iconsDir = "G:\pet projects\extensions\Mangarite\icons"
$sizes = @(16, 48, 128)

if (Test-Path $sourcePath) {
    $img = [System.Drawing.Image]::FromFile($sourcePath)
    
    foreach ($size in $sizes) {
        $bmp = New-Object System.Drawing.Bitmap($img, $size, $size)
        $outPath = Join-Path $iconsDir "icon$size.png"
        $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        Write-Host "Created $outPath"
    }
    
    $img.Dispose()
    Write-Host "All icons generated from source icon."
} else {
    Write-Host "Source icon not found at $sourcePath"
}

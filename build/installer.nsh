; LarpBrowser NSIS customization (electron-builder auto-loads build/installer.nsh).
;
; The one-click installer uninstalls the previous version before copying the
; new files. That uninstall fails with exit code 2 when the old app is still
; running, because Windows keeps its exe/dll files locked:
;   "Failed to uninstall old application files. Please try running the
;    installer again."
; Chrome's own updater closes the browser before replacing it; do the same.

!macro customInit
  ; Force-close the running browser (and any helper). 128 = wasn't running,
  ; which is fine. Give it a moment to release file handles.
  nsExec::Exec 'taskkill /F /IM LarpBrowser.exe'
  Pop $0
  Sleep 1500

  ; Half-removed install: uninstaller gone but files left behind. The old
  ; uninstall step would fail with exit code 2 forever, so clear the folder
  ; ourselves when it is unmistakably ours.
  IfFileExists "$INSTDIR\LarpBrowser.exe" 0 larpInitDone
  IfFileExists "$INSTDIR\Uninstall LarpBrowser.exe" larpInitDone
  RMDir /r "$INSTDIR"
  larpInitDone:
!macroend

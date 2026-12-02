!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customInit
  !insertmacro setInstallModePerUser
  StrCpy $hasPerMachineInstallation "0"
  StrCpy $hasPerUserInstallation "1"
!macroend

!macro customInstallMode
  ; The scope is already set in customInit. Leave the directory page active.
  Abort
!macroend

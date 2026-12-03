cask "forge" do
  version "0.4.0"
  sha256 "b6c7096127e0e263ed8689f29ee294980ff9cf236681f831c6916de87e763659"

  url "https://github.com/jordanpapaleo/forge/releases/download/v#{version}/Forge_aarch64.dmg"
  name "Forge"
  desc "Desktop coding-agent workspace"
  homepage "https://github.com/jordanpapaleo/forge"

  depends_on macos: :big_sur
  app "Forge.app"
end

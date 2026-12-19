PROJECT := SeferBiz.xcodeproj
SCHEME  := SeferBiz
export DEVICE_ID SIMULATOR_ID

.PHONY: help run icons beta beta-ios beta-mac release-mac dev install install-iphone send-iphone send-iphone-stop install-mac install-cli install-simulator simulators devices build-ios build-mac check test test-ios test-mac

help:
	@printf '%s\n' \
		'make dev             Watch edits, rebuild, and relaunch in the configured iOS simulator' \
		'make install         Install the iPhone app, the Mac app and biz side by side; each runs to the end even if another fails' \
		'make install-iphone  Build, install, and launch on every configured iPhone (DEVICE_ID, comma-separated)' \
		'make send-iphone     Build the iPhone app and serve it on your tailnet: open the printed address on the iPhone and tap Install (no cable, no TestFlight)' \
		'make send-iphone-stop  Stop serving that build' \
		'make install-mac     Build the Release macOS app, install it into /Applications, and install the biz command (SKIP_CLI=1 skips it)' \
		'make install-cli     Install just the biz command, from this checkout, at the app version' \
		'make install-simulator SIMULATOR_ID=<UDID>  Build, install, and launch in the iOS Simulator' \
		'make simulators      List available simulators and their identifiers' \
		'make devices         List available devices and their identifiers' \
		'make build-ios       Build Debug for iOS Simulator without installing' \
		'make build-mac       Build Debug for macOS (signed with your team when SeferBiz/LocalSigning.xcconfig has one) without installing' \
		'make run             Build the Debug Mac app and open it (it is not installed into /Applications)' \
		'make icons           Rebuild the Lucide icons in the asset catalog from scripts/lucide.py' \
		'make check           Check script syntax and patch whitespace' \
		'make test            Run the unit tests on the Mac (make test-ios runs them in the configured simulator)' \
		'make beta            Archive and upload the iOS and macOS builds to TestFlight (one shared build number)' \
		'make beta-ios        Archive and upload the iPhone and iPad build to TestFlight' \
		'make beta-mac        Archive and upload the Mac build to TestFlight' \
		'make release-mac     Build the downloadable Mac app (Developer ID, notarized) and its update feed into build/release/'

beta:
	@export BETA_BUILD_NUMBER=$${BETA_BUILD_NUMBER:-$$(date -u +%y%m%d%H%M)}; status=0; \
		$(MAKE) beta-ios || status=1; \
		$(MAKE) beta-mac || status=1; \
		exit $$status

beta-ios:
	bash ./scripts/beta.sh ios

beta-mac:
	bash ./scripts/beta.sh macos

release-mac:
	bash ./scripts/release_mac.sh

# The iPhone app, the Mac app and biz build side by side (they share no build output); the Mac app skips biz here
# because it has its own step. Each runs to the end even if another fails, and make fails if any did.
install:
	@fail=0; \
		$(MAKE) --no-print-directory install-iphone & ios=$$!; \
		SKIP_CLI=1 $(MAKE) --no-print-directory install-mac & mac=$$!; \
		$(MAKE) --no-print-directory install-cli & cli=$$!; \
		wait $$ios || fail=1; wait $$mac || fail=1; wait $$cli || fail=1; \
		exit $$fail

install-iphone:
	./scripts/install_iphone.sh

send-iphone:
	bash ./scripts/ota.sh publish

send-iphone-stop:
	bash ./scripts/ota.sh stop

install-mac:
	./scripts/install_mac.sh

install-cli:
	./scripts/install_cli.sh

install-simulator:
	bash ./scripts/install_simulator.sh

dev:
	python3 ./scripts/dev_simulator.py

simulators:
	xcrun simctl list devices available

devices:
	xcrun devicectl list devices

build-ios:
	xcodebuild -project $(PROJECT) -scheme $(SCHEME) -configuration Debug \
		-destination 'generic/platform=iOS Simulator' -derivedDataPath build/ios-simulator \
		CODE_SIGNING_ALLOWED=NO build

build-mac:
	bash ./scripts/build_mac.sh

run: build-mac
	open "build/macos/Build/Products/Debug/Sefer Biz.app"

icons:
	python3 ./scripts/lucide.py

check:
	bash -n scripts/install_simulator.sh
	bash -n scripts/install_iphone.sh
	bash -n scripts/ota.sh
	bash -n scripts/install_mac.sh
	bash -n scripts/install_cli.sh
	bash -n scripts/load_env.sh
	bash -n scripts/quiet.sh
	bash -n scripts/version.sh
	bash -n scripts/beta.sh
	bash -n scripts/release_mac.sh
	bash -n scripts/local_signing.sh
	bash -n scripts/quit_mac.sh
	bash -n scripts/build_mac.sh
	python3 -c "import ast, sys; ast.parse(open(sys.argv[1]).read())" scripts/lucide.py
	python3 -c "import ast, sys; ast.parse(open(sys.argv[1]).read())" scripts/dev_simulator.py
	git diff --check

test: test-mac

test-mac:
	xcodebuild test -project $(PROJECT) -scheme $(SCHEME) -configuration Debug \
		-destination 'platform=macOS' -derivedDataPath build/macos CODE_SIGNING_ALLOWED=NO

test-ios:
	@set -e; [ -f .env ] && . ./.env; \
		test -n "$$SIMULATOR_ID" || { echo 'Set SIMULATOR_ID in apple/.env (see make simulators)'; exit 1; }; \
		xcodebuild test -project $(PROJECT) -scheme $(SCHEME) -configuration Debug \
			-destination "platform=iOS Simulator,id=$$SIMULATOR_ID" -derivedDataPath build/ios-simulator CODE_SIGNING_ALLOWED=NO

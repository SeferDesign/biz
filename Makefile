# Installs every Apple-side client of Biz on this Mac in one go: the Mac app, the iPhone app and the biz command.
# It replaces /Applications/Sefer Biz.app and the app on your phone, so run it on purpose. The phone needs DEVICE_ID in apple/.env.
# The three build side by side and each runs to the end even if another fails; make fails if any did (see apple/Makefile).
.PHONY: install

install:
	@$(MAKE) --no-print-directory -C apple install

TARGET := iphone:clang:14.5:15.0
ARCHS = arm64 arm64e

include $(THEOS)/makefiles/common.mk

BUNDLE_NAME = SafariModernizerPrefs
SafariModernizerPrefs_FILES = SMRootListController.m SMStyle.m
SafariModernizerPrefs_CFLAGS = -fobjc-arc -I..
SafariModernizerPrefs_FRAMEWORKS = UIKit
SafariModernizerPrefs_PRIVATE_FRAMEWORKS = Preferences
SafariModernizerPrefs_INSTALL_PATH = /Library/PreferenceBundles

include $(THEOS_MAKE_PATH)/bundle.mk

CXX ?= c++
CXXFLAGS ?= -O3 -march=native
COMMON = -std=c++17 -ffp-contract=off -fopenmp -Wall -Wextra
OUT ?= ../../build/engine23
DEPS = $(wildcard *.hpp ../cluster23/*.hpp) ../train22/game.hpp ../equity.cpp
BRIDGE = kernel.cpp ../train22/kernel.cpp ../belief22/kernel.cpp $(DEPS)
TOOLS = train pack transfer arena improve
# The revision each checkpoint segment records. A tree with uncommitted
# changes under competition/ is marked -dirty. Without git it is "unknown",
# unless REVISION=... states it.
ifndef REVISION
REVISION := $(shell sh revision.sh)
endif
STAMP = -DRIFFLE_REVISION='"$(REVISION)"'
BUILD = $(CXX) $(CXXFLAGS) $(COMMON) $(STAMP) -DCLUSTER23
.PHONY: all test long plain
all: $(addprefix $(OUT)/,$(TOOLS)) $(OUT)/equity.so
long: $(OUT)/train-long $(OUT)/pack-long
# Signed regrets in both precisions. The packers read either rule.
plain: $(OUT)/train-plain $(OUT)/train-long-plain
$(OUT):
	mkdir -p $@
$(OUT)/%: %.cpp $(DEPS) | $(OUT)
	$(BUILD) $< -o $@
$(OUT)/%-long: %.cpp $(DEPS) | $(OUT)
	$(BUILD) -DRIFFLE_LONG $< -o $@
$(OUT)/%-plain: %.cpp $(DEPS) | $(OUT)
	$(BUILD) -DRIFFLE_PLAIN_REGRET $< -o $@
$(OUT)/train-long-plain: train.cpp $(DEPS) | $(OUT)
	$(BUILD) -DRIFFLE_LONG -DRIFFLE_PLAIN_REGRET $< -o $@
$(OUT)/equity.so: $(BRIDGE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) -fPIC -shared kernel.cpp -o $@
$(OUT)/test_prices: test_prices.cpp $(BRIDGE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) test_prices.cpp -o $@
$(OUT)/test_translate: test_translate.cpp $(BRIDGE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) test_translate.cpp -o $@
$(OUT)/test_snapshot: test_snapshot.cpp | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) test_snapshot.cpp -o $@
test: all long plain $(OUT)/test_prices $(OUT)/test_translate $(OUT)/test_snapshot
	$(OUT)/test_prices priced.bin
	$(OUT)/test_translate priced.bin
	python3 test_training.py $(OUT)
.PHONY: replay
# Candidate, load-guard, audit-log and fixed-replay checks on the stand-in skeleton.
replay: $(OUT)/equity.so
	python3 ../replay24/test_live.py $(OUT)/equity.so
-include distributed.mk

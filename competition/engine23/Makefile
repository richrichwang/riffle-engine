CXX ?= c++
CXXFLAGS ?= -O3 -march=native
COMMON = -std=c++17 -ffp-contract=off -fopenmp -Wall -Wextra
OUT ?= ../../build/engine23
DEPS = $(wildcard *.hpp ../cluster23/*.hpp) ../train22/game.hpp ../equity.cpp
BRIDGE = kernel.cpp ../train22/kernel.cpp ../belief22/kernel.cpp $(DEPS)
TOOLS = train pack transfer arena improve
.PHONY: all test long plain
all: $(addprefix $(OUT)/,$(TOOLS)) $(OUT)/equity.so
long: $(OUT)/train-long $(OUT)/pack-long
plain: $(OUT)/train-plain
$(OUT):
	mkdir -p $@
$(OUT)/%: %.cpp $(DEPS) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) -DCLUSTER23 $< -o $@
$(OUT)/%-long: %.cpp $(DEPS) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) -DCLUSTER23 -DRIFFLE_LONG $< -o $@
$(OUT)/%-plain: %.cpp $(DEPS) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) -DCLUSTER23 -DRIFFLE_PLAIN_REGRET $< -o $@
$(OUT)/equity.so: $(BRIDGE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) -fPIC -shared kernel.cpp -o $@
$(OUT)/test_prices: test_prices.cpp $(BRIDGE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) test_prices.cpp -o $@
$(OUT)/test_translate: test_translate.cpp $(BRIDGE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) test_translate.cpp -o $@
test: all long plain $(OUT)/test_prices $(OUT)/test_translate
	$(OUT)/test_prices priced.bin
	$(OUT)/test_translate priced.bin
	python3 test_training.py $(OUT)
.PHONY: replay
# Candidate, load-guard, audit-log and fixed-replay checks on the stand-in skeleton.
replay: $(OUT)/equity.so
	python3 ../replay24/test_live.py $(OUT)/equity.so
-include distributed.mk

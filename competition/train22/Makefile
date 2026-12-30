CXX ?= c++
MPICXX ?= mpicxx
CXXFLAGS ?= -O3 -march=native
COMMON = -std=c++17 -ffp-contract=off -fopenmp -Wall -Wextra
OUT ?= ../../build/train22
SOURCE = train.cpp game.hpp sample.hpp ../equity.cpp
.PHONY: all test mpi target response
all: $(OUT)/train $(OUT)/arena
mpi: $(OUT)/train-mpi
target: $(OUT)/train-target
response: $(OUT)/response
$(OUT)/response: response.cpp game.hpp ../equity.cpp | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) response.cpp -o $@
$(OUT):
	mkdir -p $@
$(OUT)/train: $(SOURCE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) train.cpp -o $@
$(OUT)/arena: arena.cpp $(SOURCE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) arena.cpp -o $@
$(OUT)/train-mpi: $(SOURCE) | $(OUT)
	$(MPICXX) $(CXXFLAGS) $(COMMON) -DRIFFLE_MPI train.cpp -o $@
$(OUT)/train-target: $(SOURCE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) $(GPUFLAGS) -DRIFFLE_TARGET train.cpp -o $@
$(OUT)/rules: game_test.cpp $(SOURCE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) -UNDEBUG game_test.cpp -o $@
$(OUT)/bridge: test_bridge.cpp kernel.cpp ../belief22/kernel.cpp $(SOURCE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(COMMON) -UNDEBUG test_bridge.cpp -o $@
test: all $(OUT)/rules $(OUT)/bridge
	$(OUT)/rules
	$(OUT)/bridge
	python3 test_training.py $(OUT)/train

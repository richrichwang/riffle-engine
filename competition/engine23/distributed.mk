# Include this after the primary engine targets. All these tools are optional.
OUT ?= ../../build/engine23
DIST_MPI_CXX ?= mpicxx
DIST_MPI_LIBS ?=
DIST_FLAGS ?= -std=c++17 -O2 -fopenmp -ffp-contract=off
DIST_OFFLOAD ?=
DIST_DIR = $(OUT)/distributed
DIST_INPUTS = learn.hpp lineage.hpp tree.hpp ../train22/game.hpp ../equity.cpp $(wildcard ../cluster23/*.hpp)
.PHONY: distributed distributed-cpu distributed-mpi distributed-target distributed-multi distributed-test distributed-long distributed-long-test
distributed: distributed-cpu distributed-mpi distributed-target $(DIST_DIR)/pack
distributed-cpu: $(DIST_DIR)/cpu
distributed-mpi: $(DIST_DIR)/mpi
distributed-target: $(DIST_DIR)/target
distributed-multi: $(DIST_DIR)/multi
distributed-test: distributed
	python3 distributed_test.py $(DIST_DIR)
distributed-long: $(DIST_DIR)/long/cpu $(DIST_DIR)/long/mpi $(DIST_DIR)/long/pack
distributed-long-test: distributed-long $(DIST_DIR)/long/target
	python3 distributed_test.py --long $(DIST_DIR)/long

$(DIST_DIR) $(DIST_DIR)/long:
	mkdir -p $@
$(DIST_DIR)/long/%: DIST_PRECISION := -DRIFFLE_LONG
$(DIST_DIR)/cpu $(DIST_DIR)/mpi $(DIST_DIR)/target $(DIST_DIR)/multi $(DIST_DIR)/pack: | $(DIST_DIR)
$(DIST_DIR)/long/cpu $(DIST_DIR)/long/mpi $(DIST_DIR)/long/target $(DIST_DIR)/long/multi $(DIST_DIR)/long/pack: | $(DIST_DIR)/long
$(DIST_DIR)/cpu $(DIST_DIR)/long/cpu: distributed.cpp $(DIST_INPUTS) distributed.mk
	$(CXX) $(DIST_FLAGS) $(STAMP) $(DIST_PRECISION) $< -o $@
$(DIST_DIR)/mpi $(DIST_DIR)/long/mpi: distributed.cpp $(DIST_INPUTS) distributed.mk
	$(DIST_MPI_CXX) $(DIST_FLAGS) $(STAMP) $(DIST_PRECISION) -DRIFFLE_MPI $< $(DIST_MPI_LIBS) -o $@
$(DIST_DIR)/target $(DIST_DIR)/long/target: distributed.cpp $(DIST_INPUTS) distributed.mk
	$(CXX) $(DIST_FLAGS) $(STAMP) $(DIST_PRECISION) $(DIST_OFFLOAD) -DRIFFLE_TARGET $< -o $@
$(DIST_DIR)/multi $(DIST_DIR)/long/multi: distributed.cpp $(DIST_INPUTS) distributed.mk
	$(DIST_MPI_CXX) $(DIST_FLAGS) $(STAMP) $(DIST_PRECISION) $(DIST_OFFLOAD) -DRIFFLE_MPI -DRIFFLE_TARGET $< $(DIST_MPI_LIBS) -o $@
$(DIST_DIR)/pack $(DIST_DIR)/long/pack: pack.cpp policy.hpp $(DIST_INPUTS) distributed.mk
	$(CXX) $(DIST_FLAGS) $(STAMP) $(DIST_PRECISION) -DCLUSTER23 $< -o $@

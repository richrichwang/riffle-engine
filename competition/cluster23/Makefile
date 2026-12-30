CXX ?= c++
CXXFLAGS ?= -O3
FLAGS = -std=c++17 -ffp-contract=off -fopenmp -Wall -Wextra
OUT ?= ../../build/cluster23
JOBS ?= 2
BASE = ../train22/game.hpp ../equity.cpp features.hpp
CODES = $(BASE) book.hpp cluster.hpp alignment.hpp
ALL = $(CODES) correction.hpp ranked.hpp
.PHONY: test check reproduce
test: $(OUT)/test
	$(OUT)/test
check: test $(OUT)/integration
	$(OUT)/integration
reproduce: check $(OUT)/learn $(OUT)/calibrate $(OUT)/audit
	OMP_NUM_THREADS=$(JOBS) $(OUT)/learn > $(OUT)/new-book.hpp 2> $(OUT)/new-fit.ndjson
	cmp book.hpp $(OUT)/new-book.hpp
	cmp fit.ndjson $(OUT)/new-fit.ndjson
	OMP_NUM_THREADS=$(JOBS) $(OUT)/calibrate > $(OUT)/new-correction.hpp
	cmp correction.hpp $(OUT)/new-correction.hpp
	OMP_NUM_THREADS=$(JOBS) $(OUT)/audit > $(OUT)/new-audit.ndjson
	cmp audit.ndjson $(OUT)/new-audit.ndjson
	OMP_NUM_THREADS=$(JOBS) $(OUT)/audit --confirm > $(OUT)/new-confirm.ndjson
	cmp confirm.ndjson $(OUT)/new-confirm.ndjson
$(OUT):
	mkdir -p $@
$(OUT)/test: test.cpp $(ALL) | $(OUT)
	$(CXX) $(CXXFLAGS) $(FLAGS) $< -o $@
$(OUT)/integration: integration.cpp $(ALL) ../engine23/tree.hpp | $(OUT)
	$(CXX) $(CXXFLAGS) $(FLAGS) $< -o $@
$(OUT)/audit: audit.cpp $(ALL) | $(OUT)
	$(CXX) $(CXXFLAGS) $(FLAGS) $< -o $@
$(OUT)/learn: learn.cpp $(BASE) | $(OUT)
	$(CXX) $(CXXFLAGS) $(FLAGS) $< -o $@
$(OUT)/calibrate: calibrate.cpp $(CODES) | $(OUT)
	$(CXX) $(CXXFLAGS) $(FLAGS) $< -o $@

# A separate, opt-in first-discard cache. A verified archive binary can be
# embedded via LUT_FILE=/absolute/path/first23.bin without rebuilding it.
LUT_FILE ?= $(OUT)/first23.bin
LUT_FLAGS = -DRIFFLE_FIRST_LUT -I$(abspath $(OUT))
.PHONY: lut lut-check
lut: $(OUT)/first23_data.hpp
lut-check: $(OUT)/first_test $(OUT)/integration-lut
	OMP_NUM_THREADS=$(JOBS) $(OUT)/first_test $(LUT_FILE)
	$(OUT)/integration-lut
$(OUT)/first_generate: first_generate.cpp first_lut.hpp $(ALL) | $(OUT)
	$(CXX) $(CXXFLAGS) $(FLAGS) $< -o $@
$(OUT)/first23.bin: $(OUT)/first_generate
	OMP_NUM_THREADS=$(JOBS) $< --build $@
$(OUT)/first23_data.hpp: $(OUT)/first_generate $(LUT_FILE)
	$< --embed $(LUT_FILE) > $@.part
	mv $@.part $@
$(OUT)/first_test: first_test.cpp first_lut.hpp $(OUT)/first23_data.hpp $(ALL)
	$(CXX) $(CXXFLAGS) $(FLAGS) $(LUT_FLAGS) $< -o $@
$(OUT)/integration-lut: integration.cpp first_lut.hpp $(OUT)/first23_data.hpp $(ALL) ../engine23/tree.hpp
	$(CXX) $(CXXFLAGS) $(FLAGS) $(LUT_FLAGS) $< -o $@

.PHONY: lut-training
TRAIN_SRC = ../engine23/train.cpp ../engine23/learn.hpp ../engine23/tree.hpp $(ALL)
lut-training: $(OUT)/train-direct $(OUT)/train-lut
	python3 first_training.py $(OUT)
$(OUT)/train-direct: $(TRAIN_SRC) | $(OUT)
	$(CXX) $(CXXFLAGS) $(FLAGS) -DCLUSTER23 $< -o $@
$(OUT)/train-lut: $(TRAIN_SRC) first_lut.hpp $(OUT)/first23_data.hpp
	$(CXX) $(CXXFLAGS) $(FLAGS) $(LUT_FLAGS) -DCLUSTER23 $< -o $@

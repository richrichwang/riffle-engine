# Builds bupticybee/TexasSolver (console branch) for scripts/peers2-run.py without copying it:
# the sources are read from TEXAS_SOURCE, by default /peers/TexasSolver in the bench container.
#
# The project's own CMakeLists.txt is not used because it also configures its vendored
# pybind11, which needs Python's distutils (gone since Python 3.12). The library target
# below lists the same source directories; flags are upstream's release flags (-O3, OpenMP)
# plus the native CPU switch passed by scripts/peers2-linux.sh.
#
#   console_solver  the project's unmodified command-line program
#   peers2-texas    driver.cpp, this repository's adapter around the same library
cmake_minimum_required(VERSION 3.15)
project(peers2_texas CXX)
set(TEXAS_SOURCE "/peers/TexasSolver" CACHE PATH "TexasSolver checkout at the pinned commit")
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
set(CMAKE_CXX_FLAGS_RELEASE "-O3")
find_package(OpenMP REQUIRED)
add_subdirectory(${TEXAS_SOURCE}/ext/fmt fmt EXCLUDE_FROM_ALL)
set(lib_src)
foreach(dir "" /compairer /nodes /ranges /tools /trainable /solver /runtime)
  aux_source_directory(${TEXAS_SOURCE}/src${dir} lib_src)
endforeach()
list(FILTER lib_src EXCLUDE REGEX "/src/console\\.cpp$")
add_library(TexasSolver STATIC ${lib_src})
target_include_directories(TexasSolver PUBLIC ${TEXAS_SOURCE}/include)
target_link_libraries(TexasSolver PUBLIC fmt OpenMP::OpenMP_CXX)
add_executable(console_solver ${TEXAS_SOURCE}/src/console.cpp)
target_link_libraries(console_solver TexasSolver)
if(EXISTS ${CMAKE_CURRENT_SOURCE_DIR}/driver.cpp)
  add_executable(peers2-texas driver.cpp)
  target_link_libraries(peers2-texas TexasSolver)
endif()

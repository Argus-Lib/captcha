cmake_minimum_required(VERSION 3.16)
project(argus_captcha LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(OpenSSL REQUIRED)

add_library(argus STATIC src/argus.cpp)
target_include_directories(argus PUBLIC include third_party)
target_link_libraries(argus PUBLIC OpenSSL::Crypto)

enable_testing()
add_executable(vectors_test tests/vectors_test.cpp)
target_link_libraries(vectors_test PRIVATE argus)
add_test(NAME vectors COMMAND vectors_test "${ARGUS_VECTOR}")

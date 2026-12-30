// 每个优化阶段均有可观察的改写
int limit = 2 + 2;
int i = 0, result = 0;
while (i < limit) {
    i = i + 1;
}

if (limit == 4) {
    int unused = 99;
    result = (i + 0) * 1;
} else {
    result = -1;
}
bool correct = result == 4;
